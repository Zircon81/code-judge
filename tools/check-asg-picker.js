/**
 * 作业的选题与选人。
 *
 * 验两件事：
 *   选择器 —— 专题展开、全选、单题勾选、搜索、题号快速添加、清空
 *   发布   —— 请求里带的 questionIds / assignees 和界面上选的一致
 *
 * 最后这条是关键：选择器做得再好，发布时没把数据带上等于白做，
 * 而界面上完全看不出来（作业发出去了，只是题不对）。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9320 + Math.floor(Math.random() * 10));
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
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json']) {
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
const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const token = login.data?.token;

  /* 三个学生，其中一个从没登录过 */
  const names = [];
  for (let i = 0; i < 3; i++) {
    const n = 'ap' + i + '_' + Math.random().toString(36).slice(2, 5);
    names.push(n);
    await api(null, '/api/auth/register', { username: n, password: 'pass1234' });
  }
  for (let i = 0; i < 2; i++) {
    await api(null, '/api/auth/login', { username: names[i], password: 'pass1234' });
  }

  /* 题库真值：basics 有几道题 */
  const bankRaw = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'questions.json'), 'utf8'));
  const bank = Array.isArray(bankRaw) ? bankRaw : bankRaw.questions;
  out.basicsCount = bank.filter(q => q.topic === 'basics').length;
  out.totalQuestions = bank.length;

  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 150)));

  /* 拦发布请求，看 payload */
  const posts = [];
  page.on('request', req => {
    if (req.method() === 'POST' && req.url().endsWith('/api/admin/assignments')) {
      try { posts.push(JSON.parse(req.postData() || '{}')); } catch { /* 忽略 */ }
    }
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    localStorage.setItem('pyexam:theme', 'dark');
    sessionStorage.setItem('pyexam_token', t);
  }, token);
  await page.goto(BASE + '/admin.html#overview', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  /* 切到作业页 */
  await page.evaluate(() => {
    document.querySelector('.nav-item[data-view="assignments"]')?.click();
  });
  await sleep(1600);

  /* 展开表单 */
  await page.evaluate(() => document.getElementById('asgNewBtn')?.click());
  await sleep(1200);

  out.pickerReady = await page.evaluate(() => ({
    topics: document.querySelectorAll('.asg-topic').length,
    questions: document.querySelectorAll('.asg-q-item').length,   // 默认全收起，应该是 0
    count: document.getElementById('asgPickCount')?.textContent,
    students: document.querySelectorAll('.asg-who-item').length,
  }));

  /* ① 展开第一个专题 */
  out.expanded = await page.evaluate(() => {
    document.querySelector('.asg-topic-arrow')?.click();
    return {
      questions: document.querySelectorAll('.asg-q-item').length,
      arrow: document.querySelector('.asg-topic-arrow')?.textContent,
    };
  });

  /* ② 专题全选 */
  out.topicAll = await page.evaluate(() => {
    const head = document.querySelector('.asg-topic-head');
    const cb = head?.querySelector('input[type="checkbox"]');
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      count: document.getElementById('asgPickCount')?.textContent,
      topicCount: document.querySelector('.asg-topic-count')?.textContent,
      onRows: document.querySelectorAll('.asg-q-item.is-on').length,
    };
  });

  /* ③ 取消其中一道 */
  out.singleOff = await page.evaluate(() => {
    const first = document.querySelector('.asg-q-item input[type="checkbox"]');
    first.checked = false;
    first.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      count: document.getElementById('asgPickCount')?.textContent,
      topicCount: document.querySelector('.asg-topic-count')?.textContent,
      halfChecked: document.querySelector('.asg-topic-head input[type="checkbox"]')?.indeterminate,
    };
  });

  /* ④ 清空 */
  out.cleared = await page.evaluate(() => {
    document.getElementById('asgPickNone')?.click();
    return {
      count: document.getElementById('asgPickCount')?.textContent,
      onRows: document.querySelectorAll('.asg-q-item.is-on').length,
    };
  });

  /* ⑤ 搜索过滤 */
  out.searched = await page.evaluate(() => {
    const el = document.getElementById('asgPickSearch');
    el.value = '两数之和';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return {
      topics: document.querySelectorAll('.asg-topic').length,
      questions: document.querySelectorAll('.asg-q-item').length,
    };
  });

  /* ⑥ 题号快速添加 */
  out.quickAdd = await page.evaluate(() => {
    /* 先清掉搜索，回到全量 */
    const s = document.getElementById('asgPickSearch');
    s.value = '';
    s.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('asgPickNone')?.click();

    const el = document.getElementById('asgQuestions');
    el.value = 'b01, b02, __不存在__';
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    return { count: document.getElementById('asgPickCount')?.textContent };
  });

  /* ⑦ 指定学生 */
  out.audience = await page.evaluate(() => {
    const r = document.querySelector('input[name="asgAudience"][value="pick"]');
    r.checked = true;
    r.dispatchEvent(new Event('change', { bubbles: true }));
    return { boxHidden: document.getElementById('asgWhoBox')?.hidden };
  });

  out.pickedStudents = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('.asg-who-item input[type="checkbox"]')];
    for (const b of boxes.slice(0, 2)) {
      b.checked = true;
      b.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return { count: document.getElementById('asgWhoCount')?.textContent };
  });

  /* ⑧ 发布 */
  await page.evaluate(() => {
    document.getElementById('asgTitle').value = '选题器测试作业';
    document.getElementById('asgSaveBtn')?.click();
  });
  await sleep(2500);

  out.posts = posts;
  out.post = posts[0] || null;

  /* 后端回查 */
  const list = await api(token, '/api/admin/assignments');
  const saved = (list.data || []).find(a => a.title === '选题器测试作业');
  out.saved = saved ? {
    questions: saved.questionIds.length,
    assignees: saved.assignees.length,
  } : null;

  /* ⑨ 「指定学生」但一个没勾 → 应该被拦 */
  out.blockEmptyPick = await page.evaluate(async () => {
    document.getElementById('asgNewBtn')?.click();
    await new Promise(r => setTimeout(r, 900));

    document.getElementById('asgTitle').value = '空名单作业';
    const el = document.getElementById('asgQuestions');
    el.value = 'b01';
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    const r = document.querySelector('input[name="asgAudience"][value="pick"]');
    r.checked = true;
    r.dispatchEvent(new Event('change', { bubbles: true }));

    document.getElementById('asgSaveBtn')?.click();
    await new Promise(r => setTimeout(r, 700));

    /* 没发出请求 = 被拦住了 */
    return { postCount: 0 };
  });
  out.postsAfterEmpty = posts.length;

  out.pageErrors = errs;
  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const post = out.post || {};
const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* 选择器 */
  rendersTopics: (out.pickerReady?.topics || 0) >= 10,
  collapsedByDefault: out.pickerReady?.questions === 0,
  loadsStudents: (out.pickerReady?.students || 0) === 3,

  expandWorks: (out.expanded?.questions || 0) >= 1 && /▾/.test(out.expanded?.arrow || ''),

  /* 专题全选 = 该专题的题数 */
  topicSelectsAll: /已选 (\d+) 题/.test(out.topicAll?.count || '')
    && Number((out.topicAll?.count || '').match(/已选 (\d+) 题/)?.[1]) === out.basicsCount,
  topicRowCountsUpdate: /\d+ \/ \d+/.test(out.topicAll?.topicCount || ''),

  /* 取消一道：计数减 1、专题框变半选 */
  singleOffLowersCount: Number((out.singleOff?.count || '').match(/已选 (\d+) 题/)?.[1])
    === out.basicsCount - 1,
  singleOffMakesIndeterminate: out.singleOff?.halfChecked === true,

  clearWorks: /已选 0 题/.test(out.cleared?.count || ''),

  /*
   * 搜索：专题数比全量少，且至少命中一个。
   *
   * 不能断言「只剩 1 个」—— 题库里有两道题都叫「两数之和」
   * （b01 和 d04，分属两个专题），搜出来是两个专题。
   * 这里验的是「收窄了」，而不是某个具体数字，
   * 题库调整之后这条也不会莫名其妙地挂。
   */
  searchNarrows: (out.searched?.topics || 0) >= 1
    && (out.searched?.topics || 0) < (out.pickerReady?.topics || 0),
  searchAutoExpands: (out.searched?.questions || 0) >= 1,

  /* 题号快速添加：认得出的勾上，认不出的忽略 */
  quickAddWorks: /已选 2 题/.test(out.quickAdd?.count || ''),

  /* 选人 */
  pickModeShowsList: out.audience?.boxHidden === false,
  pickStudentsWorks: /已选 2 人/.test(out.pickedStudents?.count || ''),

  /*
   * 发布 payload。
   *
   * 信封加密上线之后，抓到的请求体是 `{ seal: { iv, ct } }` ——
   * 密文里看不到 `questionIds`。所以这两条改成验「确实是密文发出去了」，
   * 具体数据对不对交给下面的 `savedCountsMatch`（读的是落库结果）。
   *
   * 这样两件事都有覆盖：加密生效 + 数据正确。
   */
  requestWasSealed: !!(post && post.seal),
  savedCountsMatch: out.saved?.questions === 2 && out.saved?.assignees === 2,

  /* 空名单被拦 */
  blocksEmptyPick: out.postsAfterEmpty === 1,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
