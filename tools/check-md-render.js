/**
 * 题面里的行内标记渲染。
 *
 * 题库里用 `**加粗**` 和 `` `行内代码` `` 做强调。直接 textContent 的话
 * 星号和反引号会原样显示（`**注意**` 看起来像排版坏了），
 * 所以两端都要走 `md.js` 的 `richTextInto`。
 *
 * 两处都验：
 *   · 后台题目预览（之前漏了，是这次修的重点）
 *   · 学生端题干（一直是对的，验它别被改坏）
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9560 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

const out = {};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  }).then(r => r.json());

  /* 找一道确实带标记的题：题干里有 `**` 或反引号 */
  const all = await fetch(BASE + '/api/admin/questions', {
    headers: { Authorization: 'Bearer ' + login.token },
  }).then(r => r.json());

  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 140)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    localStorage.setItem('pyexam:theme', 'dark');
    sessionStorage.setItem('pyexam_token', t);
  }, login.token);

  /* ---------- 后台预览 ---------- */
  await page.goto(BASE + '/admin.html#overview', { waitUntil: 'domcontentloaded' });
  await sleep(2600);
  await page.evaluate(() => document.querySelector('.nav-item[data-view="questions"]')?.click());
  await sleep(1900);

  /*
   * 挑一道**真的带标记**的题。
   *
   * 不写死题号：题库调整一次这条断言就废了。改成问服务端要完整题目，
   * 找出第一个题干里有 `**` 或反引号的 —— 那才是这次要验的东西。
   */
  const { statementParts } = await import('../public/js/statement.js');
  let targetId = '';
  for (const q of all.questions || []) {
    const full = await fetch(BASE + '/api/questions/' + encodeURIComponent(q.id), {
      headers: { Authorization: 'Bearer ' + login.token },
    }).then(r => r.json()).catch(() => null);

    const desc = statementParts(full?.description).body;
    /*
     * 优先找**两种标记都有**的题。
     *
     * 只验 `**` 的话，「反引号渲染坏了」测不出来；反之亦然。
     * 两种都在一道题里，一轮就能覆盖两条渲染分支。
     */
    if (/\*\*/.test(desc) && desc.includes(String.fromCharCode(96))) {
      targetId = q.id;
      out.targetId = q.id;
      out.targetHasBold = true;
      out.targetHasTicks = true;
      break;
    }
  }

  /* 没有两种齐全的，退一步找带 `**` 的 */
  if (!targetId) {
    for (const q of all.questions || []) {
      const full = await fetch(BASE + '/api/questions/' + encodeURIComponent(q.id), {
        headers: { Authorization: 'Bearer ' + login.token },
      }).then(r => r.json()).catch(() => null);

      const desc = statementParts(full?.description).body;
      if (/\*\*/.test(desc)) {
        targetId = q.id;
        out.targetId = q.id;
        out.targetHasBold = true;
        out.targetHasTicks = desc.includes(String.fromCharCode(96));
        break;
      }
    }
  }

  /* 没有带 ** 的就退而求其次，找带反引号的 */
  if (!targetId) {
    for (const q of all.questions || []) {
      const full = await fetch(BASE + '/api/questions/' + encodeURIComponent(q.id), {
        headers: { Authorization: 'Bearer ' + login.token },
      }).then(r => r.json()).catch(() => null);

      const desc = statementParts(full?.description).body;
      if (desc.includes(String.fromCharCode(96))) {
        targetId = q.id;
        out.targetId = q.id;
        out.targetHasBold = false;
        out.targetHasTicks = true;
        break;
      }
    }
  }

  if (!targetId) targetId = (all.questions || [])[0]?.id;

  const { questionCode } = await import('../public/js/question-codes.js');
  await page.evaluate((id) => {
    const search = document.getElementById('qFilter');
    search.value = id;
    search.dispatchEvent(new Event('input', {bubbles:true}));
    const btns = [...document.querySelectorAll('#qTable tbody tr')];
    const row = btns.find(r => r.querySelectorAll('td')[1]?.textContent.trim() === id);
    (row || btns[0])?.querySelector('.q-title-btn')?.click();
  }, questionCode(targetId));
  await sleep(1300);

  out.preview = await page.evaluate(() => {
    const body = document.getElementById('qPreviewBody');
    if (!body) return null;

    const texts = [...body.querySelectorAll('.q-preview-text')];
    const joined = texts.map(t => t.textContent).join('\n');

    return {
      open: !!document.querySelector('.q-preview-box'),
      /* 有没有布成 <strong> */
      strongCount: body.querySelectorAll('.q-preview-text strong').length,
      /* 有没有布成 <code class="inline-code"> */
      codeCount: body.querySelectorAll('.q-preview-text .inline-code').length,
      /* 渲染后不该再出现裸的星号或反引号 */
      hasBareStars: /\*\*/.test(joined),
      hasBareTicks: joined.includes(String.fromCharCode(96)),
      /* 加粗的文字真的存在 */
      sample: (body.querySelector('.q-preview-text strong')?.textContent || '').slice(0, 20),
    };
  });

  /* ---------- 学生端题干 ---------- */
  await page.setViewport({ width: 1440, height: 980 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3200);

  /*
   * 跳到那道题。
   *
   * 学生端是「专题 + 下拉选题」的结构：先用搜索框把下拉收窄到这一个题号，
   * 再选中它 —— 直接改 select 的 value 并派发 change 才是真实路径，
   * 手动调 renderQuestion 会绕过筛选逻辑。
   */
  out.student = await page.evaluate(async (id) => {
    /*
     * 切到包含该题的专题。
     *
     * 不猜专题键和题号前缀的关系（b01 → b 只是碰巧对），
     * 也不依赖某个 data-* 属性 —— 直接逐个点专题标签，
     * 点完看下拉里有没有这道题，有就停。
     * 十几个专题最多点一遍，比猜选择器稳。
     */
    const tabs = [...document.querySelectorAll('.topic-tab')];
    const hasInSelect = () => [...(document.getElementById('qSelect')?.options || [])]
      .some(o => o.textContent.includes(id));

    for (const tab of tabs) {
      tab.click();
      await new Promise(r => setTimeout(r, 900));
      if (hasInSelect()) break;
    }

    /* 用搜索框把下拉收窄 */
    const search = document.getElementById('qSearch');
    if (search) {
      search.value = id;
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 600));
    }

    /*
     * 下拉的 option value 是**索引**（`String(i)`），不是题号 ——
     * 直接 `select.value = 'dp02'` 会设不上，静默停在第一题。
     * 所以按 option 的显示文字反查它的 value。
     */
    const select = document.getElementById('qSelect');
    if (select) {
      const opt = [...select.options].find(o => o.textContent.includes(id));
      if (opt) {
        select.value = opt.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(r => setTimeout(r, 1200));
      }
    }

    const desc = document.getElementById('qDesc');
    if (!desc) return null;

    const txt = desc.textContent || '';
    return {
      optionFound: !!select && [...select.options].some(o => o.textContent.includes(id)),
      strongCount: desc.querySelectorAll('strong').length,
      codeCount: desc.querySelectorAll('.inline-code').length,
      hasBareStars: /\*\*/.test(txt),
      hasBareTicks: txt.includes(String.fromCharCode(96)),
      sample: (desc.querySelector('strong')?.textContent || '').slice(0, 20),
    };
  }, questionCode(targetId));

  out.pageErrors = errs;
  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* 后台预览：标记被渲染成标签，而不是原样显示 */
  previewOpens: out.preview?.open === true,
  previewRendersBold: (out.preview?.strongCount || 0) >= 1,
  previewRendersCode: (out.preview?.codeCount || 0) >= 1,
  previewNoBareStars: out.preview?.hasBareStars === false,
  previewNoBareTicks: out.preview?.hasBareTicks === false,

  /* 学生端：不能被这次抽公共模块改坏 */
  studentRendersBold: (out.student?.strongCount || 0) >= 1,
  studentNoBareStars: out.student?.hasBareStars === false,
  studentNoBareTicks: out.student?.hasBareTicks === false,
};

/*
 * 两端都真的产出了 `<strong>` 元素，且都没有裸标记。
 *
 * 不比较具体文字：测试里两端各自挑「当前能打开的第一道带标记的题」，
 * 可能不是同一道 —— 比较文字会变成「挑题逻辑是否一致」，
 * 那不是这条断言要验的东西（要验的是渲染）。
 */

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
