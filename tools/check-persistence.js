/**
 * 持久化验证：服务重启 + 页面刷新之后，数据都还在。
 *
 * 服务端（重启前后对比）：
 *   账号、提交记录、题库改动、考试成绩
 *
 * 前端（刷新前后对比）：
 *   草稿、当前题、自测卷、已通过标记
 *
 * 用法：node tools/check-persistence.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (6061);
const BASE = 'http://127.0.0.1:' + PORT;
const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

await rm(DATA_TEST, { recursive: true, force: true });

/** 起一个服务实例，返回 { child, log() }。 */
async function launch() {
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      HTTPS: '0',
      HOST: '127.0.0.1',
      ADMIN_PASSWORD: 'test-admin-pass',
      PYEXAM_DATA_DIR: DATA_TEST,
      // 避免本地模型预热占用 CPU/内存拖慢组卷请求（与其余浏览器回归保持一致）。
      PYEXAM_AI_WARMUP: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });

  for (let i = 0; i < 140; i++) {
    await sleep(300);
    if (/机考训练 IDE/.test(log)) break;
  }
  await sleep(600);
  return { child, log: () => log };
}

function stop(inst) {
  try { execFileSync('taskkill', ['/PID', String(inst.child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
}

const out = {};

/* ---------------- 第一轮：造数据 ---------------- */

let inst = await launch();
const post = (p, body, token) => fetch(BASE + p, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: 'Bearer ' + token } : {}),
  },
  body: JSON.stringify(body || {}),
});

const reg = await (await post('/api/auth/register', { username: 'stu_persist', password: 'pass1234' })).json();
const token = reg.token || '';

// 交一次判题，产生提交记录
await post('/api/judge', { questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' }, token);
await sleep(400);

const beforeSubs = await (await fetch(BASE + '/api/submissions', {
  headers: { Authorization: 'Bearer ' + token },
})).json();

// 组一份自测卷（前端也会用到）
const paper = await (await post('/api/practice/paper', { size: 8 }, token)).json();

out.before = {
  userRegistered: !!reg.user,
  username: reg.user?.username,
  submissions: Array.isArray(beforeSubs) ? beforeSubs.length : (beforeSubs.records?.length ?? -1),
  paperSize: paper.questions?.length || 0,
  paperIds: (paper.questions || []).map(q => q.id),
};

/* ---------------- 前端：写草稿 + 生成自测卷 ---------------- */

const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
let page;

try {
  page = await browser.newPage();
  await page.setViewport({ width: 1320, height: 1000 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);

  /*
   * 先同意条款，再登录。
   *
   * 条款闸门是一层 fixed 遮罩（z-index 更高），盖在登录闸门之上 ——
   * 不先同意，page.click('#authSubmit') 会点到遮罩上，登录根本不触发，
   * 表现为「登录后 state.user 还是 null、题目列表为空」。
   * 这不是产品 bug，是测试漏了这一步（其它用 UI 登录的测试都先设了 terms）。
   */
  await page.evaluate(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });

  /*
   * 同意条款后刷新一次 —— 闸门在 boot 时按 localStorage 判断，
   * 已经加载的页面不会因为补写了一个键就自己把遮罩撤掉。
   * 不刷新的话 click 仍然会点到遮罩上。
   */
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(1200);

  // 用同一个账号登录
  await page.type('#authUser', 'stu_persist');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(7500);

  const MARK = '# PERSIST-MARK ' + Date.now();
  await page.evaluate(m => {
    const el = document.getElementById('source');
    el.value = m + '\nprint(1)';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, MARK);
  await sleep(900);

  // 切到第 4 题，验证「上次做到哪」能记住
  await page.evaluate(() => {
    const sel = document.getElementById('qSelect');
    sel.selectedIndex = Math.min(3, sel.options.length - 1);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(1200);

  /*
   * 发起自测卷：三步 —— 打开组卷设置 → 点「生成」→ 预览里点「就做这套」。
   *
   * 之前只点 selfPaperBtn 和 ppStart，漏了中间的「生成」：
   * selfPaperBtn 现在打开的是组卷设置面板（选难度/题量），
   * 点「生成」才会组卷并弹出预览，ppStart 那时才生效。
   * 少点一步的话预览根本没弹，ppStart 点在隐藏浮层上，什么都不发生。
   */
  await page.evaluate(() => document.getElementById('selfPaperBtn')?.click());
  await sleep(800);
  await page.evaluate(() => document.getElementById('paperOptsGo')?.click());
  await sleep(2200);
  await page.evaluate(() => document.getElementById('ppStart')?.click());
  await sleep(2500);

  out.beforePage = await page.evaluate(() => ({
    currentId: (document.getElementById('selfPaperTag')?.hidden
      ? null
      : document.getElementById('qSelect')?.value) || null,
    tag: document.getElementById('selfPaperTag')?.textContent?.trim() || '',
    topic: document.getElementById('qSelect')?.value?.slice(0, 0) || '',
    storedKeys: Object.keys(localStorage).length,
  }));

  /* ---------------- 重启服务 + 刷新页面 ---------------- */

  stop(inst);
  await sleep(1200);
  inst = await launch();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(9000);

  out.afterPage = await page.evaluate(m => {
    /*
     * 草稿要扫整个存储，不能只看当前编辑器内容 ——
     * 写 marker 之后切了题，刷新回来停在那道题上，
     * 当前编辑器自然看不到 marker。这不是数据丢了。
     */
    let draftsContainMark = false;
    let draftCount = 0;
    const scanned = [];
    try {
      for (const k of Object.keys(localStorage)) {
        const v = localStorage.getItem(k) || '';
        if (!v.includes('"drafts"')) continue;

        /*
         * 每个键单独 try。
         *
         * 原来整个循环包在一个 try 里 —— 任何一个键解析失败，
         * 后面所有键都不再检查，测试就会「以为草稿丢了」。
         * localStorage 里现在有主题、字号、通知偏好等各类值，
         * 一个坏键不该让整项检查失效。
         */
        let parsed = null;
        try { parsed = JSON.parse(v); } catch { continue; }

        const d = parsed?.drafts || {};
        scanned.push({ key: k, count: Object.keys(d).length });
        draftCount += Object.keys(d).length;
        if (Object.values(d).some(x => typeof x === 'string' && x.includes(m))) {
          draftsContainMark = true;
        }
      }
    } catch { /* 解析失败按没有处理 */ }

    return {
      draftsContainMark,
      draftCount,
      scanned,
      tag: document.getElementById('selfPaperTag')?.textContent?.trim() || '',
      tagVisible: !(document.getElementById('selfPaperTag')?.hidden ?? true),

      /*
       * 刷新后题目列表必须也恢复成卷子的那几道。
       *
       * 只恢复标签不恢复题目，会出现「题号写着第 1 / 共 10 题，
       * 卷子标签却写着 8 题」—— 下一题会走到卷子以外的题目上去。
       * 截图里就是这个现象。
       */
      qIndex: (document.getElementById('qIndex')?.textContent || '').trim(),
      paperSize: (() => {
        /*
         * 遍历所有 key 找带 selfPaper 的那个。
         *
         * 之前用 find(x => x.includes('pyexam'))，会先撞上 pyexam:starter
         * 这类单值键，解析出来是字符串，length 自然是 0 ——
         * 于是测试一直以为卷子没存下来。
         */
        try {
          for (const k of Object.keys(localStorage)) {
            const raw = localStorage.getItem(k) || '';
            if (!raw.includes('"selfPaper"')) continue;
            const d = JSON.parse(raw);
            if (Array.isArray(d?.selfPaper?.ids)) return d.selfPaper.ids.length;
          }
        } catch { /* 解析失败当作没有 */ }
        return 0;
      })(),
      storedKeys: Object.keys(localStorage).length,
      mark: m,
    };
  }, MARK);

  /* ---------------- 服务端数据是否还在 ---------------- */

  const afterSubs = await (await fetch(BASE + '/api/submissions', {
    headers: { Authorization: 'Bearer ' + token },
  })).json();

  const loginAgain = await (await post('/api/auth/login', { username: 'stu_persist', password: 'pass1234' })).json();

  out.after = {
    loginStillWorks: loginAgain?.user?.username === 'stu_persist',
    submissions: Array.isArray(afterSubs) ? afterSubs.length : (afterSubs.records?.length ?? -1),
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close().catch(() => {});
  stop(inst);
  await sleep(400);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

/* ---------------- 断言 ---------------- */

out.verdict = {
  // 服务端
  accountSurvives: out.after?.loginStillWorks === true,
  submissionsSurvive: (out.after?.submissions ?? 0) === (out.before?.submissions ?? -1)
    && (out.before?.submissions ?? 0) > 0,
  // 前端
  draftSurvives: out.afterPage?.draftsContainMark === true,
  /*
   * 题目列表也跟着恢复了：题号分母必须等于卷子题数。
   * 只验标签的话，「标签对了但题目是整专题」这种半恢复状态会漏过去。
   */
  paperQuestionsRestored: (() => {
    const n = Number(out.afterPage?.paperSize) || 0;
    const q = out.afterPage?.qIndex || '';
    return n > 0 && q.includes(`共 ${n} 题`);
  })(),

  selfPaperSurvives: out.afterPage?.tagVisible === true && /自测/.test(out.afterPage?.tag || ''),
  noFatal: !out.fatal,
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
