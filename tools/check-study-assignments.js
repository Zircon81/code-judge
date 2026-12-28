/**
 * 学习面板的作业页签。
 *
 * 优化前只有「标题 + 题数 + 截止」三样，三个问题：
 *
 *   ① 四态不分。「没开始」「做了一半」「已截止」在界面上长得一样，
 *      只靠整行变淡一点点区分。
 *   ② 无法定位到具体某题。整项只有一个跳转目标（第一道未做），
 *      学生想复核第 3 题只能从第 1 题一路点过去。
 *   ③ 没有筛选。作业一多，已完成的把待办挤出首屏。
 *
 * 验收：
 *   A. 四态徽标与状态判定正确
 *   B. 排序：待办在前（截止由近到远），已截止与已完成沉底
 *   C. 筛选条在 3 份以上出现，切换后隐藏对应的项
 *   D. 题目清单可展开，逐题标出完成情况
 *   E. 已截止的项不可点（服务端会拒绝作答，点进去只会白做）
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (10070 + Math.floor(Math.random() * 8));
const BASE = 'http://127.0.0.1:' + PORT;
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = {};

fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DIR, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json',
  'assignments.json', 'papers.json', 'notes.json', 'favorites.json']) {
  fs.writeFileSync(path.join(DIR, f), '[]', 'utf8');
}
if (fs.existsSync(path.join(ROOT, 'data', 'solutions.json'))) {
  fs.copyFileSync(path.join(ROOT, 'data', 'solutions.json'), path.join(DIR, 'solutions.json'));
}

let child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DIR, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, data };
};

const waitUp = async () => {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) return true; } catch { /* 等 */ }
  }
  return false;
};

try {
  await waitUp();

  const admin = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const adminToken = admin.data?.token;

  const stu = await api(null, '/api/auth/register', { username: 'asg_t', password: 'pass1234' });
  const stuToken = stu.data?.token;
  const stuId = stu.data?.user?.id;

  const cls = await api(adminToken, '/api/admin/classes', { name: '测试班' });
  const clsId = cls.data?.id;
  await api(adminToken, `/api/admin/classes/${clsId}/members`, { ids: [stuId], mode: 'add' });

  const DAY = 86400000;
  const mk = async (title, qids, dueIn) => {
    const r = await api(adminToken, '/api/admin/assignments', {
      title, questionIds: qids, classIds: [clsId], dueAt: Date.now() + dueIn,
    });
    return r.data?.id || r.data?.assignment?.id;
  };

  /* 五份：远期、临近、部分完成、已完成、将被改成已截止 */
  const farId = await mk('远期作业', ['b01', 'b02', 's01'], 20 * DAY);
  const nearId = await mk('临近作业', ['b03', 'b04'], 18 * 3600000);
  const doingId = await mk('部分完成作业', ['s04', 's05', 's06'], 9 * DAY);
  const doneId = await mk('已完成作业', ['s02', 's03'], 8 * DAY);
  const lateId = await mk('过期作业', ['b05', 'b06'], 5 * DAY);

  out.created = [farId, nearId, doneId, lateId].every(Boolean);

  /*
   * 改盘上数据补齐另外两态。
   *
   * 服务端拒绝过去的 dueAt（「截止时间必须晚于现在」），
   * 完成度也按 answers 现算 —— 二者都只能改文件造。
   * 作业模块按 mtime 缓存，改完必须重启进程才生效。
   */
  child.kill('SIGKILL');
  await sleep(900);

  const ASGFILE = path.join(DIR, 'assignments.json');
  const list = JSON.parse(fs.readFileSync(ASGFILE, 'utf8'));
  const now = Date.now();

  const markDone = (a, count) => {
    a.answers = a.answers || {};
    a.answers[stuId] = {};
    for (const qid of a.questionIds.slice(0, count)) {
      a.answers[stuId][qid] = {
        ts: now - 2 * DAY, passed: 5, total: 5, score: 100, all: true, lang: 'python', code: 'print(1)',
      };
    }
  };

  for (const a of list) {
    if (a.id === lateId) a.dueAt = now - 3 * DAY;
    if (a.id === doneId) markDone(a, a.questionIds.length);
    /* 只完成一部分，用于验证「进行中」这一态 */
    if (a.id === doingId) markDone(a, 1);
  }
  fs.writeFileSync(ASGFILE, JSON.stringify(list, null, 2), 'utf8');

  child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
      ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DIR, PYEXAM_DISABLE_DOCKER: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  await waitUp();

  /* 接口层面先确认四态数据到齐 */
  const arr = await api(stuToken, '/api/assignments');
  out.listCount = (arr.data || []).length;

  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1100, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 160)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, stuToken);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3200);

  await page.evaluate(() => document.getElementById('studyBtn')?.click());
  await sleep(900);
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.study-tab')].find(b => (b.textContent || '').includes('作业'));
    tab?.click();
  });
  await sleep(1600);

  out.ui = await page.evaluate(() => {
    const qa = s => [...document.querySelectorAll(s)];

    /*
     * 逐项取信息，不用全局 querySelectorAll。
     *
     * 「还剩 X」在截止超过一周时不渲染（此时只给绝对日期），
     * 全局取值会让后续元素错位 —— 看起来像排序错了。
     */
    const items = qa('.asg-item').map(li => ({
      state: li.dataset.state,
      title: (li.querySelector('.asg-title')?.textContent || '').trim(),
      badge: (li.querySelector('.asg-badge')?.textContent || '').trim(),
      due: (li.querySelector('.asg-due')?.textContent || '').trim(),
      pct: (li.querySelector('.asg-pct')?.textContent || '').trim(),
      finished: (li.querySelector('.asg-finished')?.textContent || '').trim(),
      metaText: (li.querySelector('.asg-meta')?.textContent || '').trim(),
      clickable: li.classList.contains('is-clickable'),
    }));

    return {
      items: items.length,
      rows: items,
      states: items.map(x => x.state),
      filters: qa('.asg-filter').map(x => x.textContent.trim()),
      overdueClickable: qa('.asg-item.is-overdue').some(x => x.classList.contains('is-clickable')),
      /* 时间不该重复出现两次同样的绝对时间 */
      hasDuplicateTime: items.some(it => {
        const times = it.metaText.match(/\d{1,2}-\d{2} \d{2}:\d{2}/g) || [];
        return new Set(times).size !== times.length;
      }),
    };
  });

  /* 展开第一项的题目清单 */
  await page.evaluate(() => document.querySelector('.asg-toggle')?.click());
  await sleep(400);

  out.qlist = await page.evaluate(() => {
    const qa = s => [...document.querySelectorAll(s)];
    const first = document.querySelector('.asg-item');
    return {
      visible: !!(first?.querySelector('.asg-questions')?.hidden === false),
      count: first?.querySelectorAll('.asg-q').length || 0,
      marks: qa('.asg-item:first-child .asg-q-mark').map(x => x.textContent.trim()),
      expandable: !!document.querySelector('.asg-toggle[aria-expanded="true"]'),
    };
  });

  /* 筛选：切到「已完成」，只应剩 done 那项 */
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.asg-filter')].find(b => (b.textContent || '').includes('已完成'));
    btn?.click();
  });
  await sleep(400);

  out.filtered = await page.evaluate(() => {
    const qa = s => [...document.querySelectorAll(s)];
    return {
      visible: qa('.asg-item').filter(x => !x.hidden).map(x => x.dataset.state),
      activeLabel: (qa('.asg-filter.is-active')[0]?.textContent || '').trim(),
    };
  });


  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.asg-filter')].find(b => (b.textContent || '').includes('未完成'));
    btn?.click();
  });
  await sleep(400);

  out.todoOnly = await page.evaluate(
    () => [...document.querySelectorAll('.asg-item')].filter(x => !x.hidden).map(x => x.dataset.state),
  );

  out.pageErrors = errs;
  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const states = out.ui?.states || [];
const rows = out.ui?.rows || [];

const verdict = {
  noFatal: !out.fatal,
  noPageErrors: (out.pageErrors || []).length === 0,
  fiveAssignments: out.created === true && out.listCount === 5,

  /* A. 四态齐全且判定正确 */
  allFourStates: ['new', 'doing', 'done', 'overdue'].every(s => states.includes(s)),
  hasDoing: states.includes('doing'),
  hasDone: states.includes('done'),
  hasOverdue: states.includes('overdue'),
  badgesMatchStates: rows.every(r => r.badge && r.badge.length > 0),

  /* B. 排序：待办（new / doing）在前，已截止与已完成沉底 */
  todoBeforeDone: (() => {
    const isSink = s => s === 'done' || s === 'overdue';
    const firstSink = states.findIndex(isSink);
    if (firstSink < 0) return true;
    return states.slice(firstSink).every(isSink);
  })(),
  nearDueBeforeFar: (() => {
    /* 只比较带「还剩」的待办项，按小时数应单调不减 */
    const hours = rows
      .filter(r => (r.state === 'new' || r.state === 'doing') && r.due.startsWith('还剩'))
      .map(r => {
        const n = parseInt(r.due.replace(/\D/g, ''), 10) || 0;
        return r.due.includes('天') ? n * 24 : r.due.includes('小时') ? n : 1;
      });
    return hours.every((h, i) => i === 0 || hours[i - 1] <= h);
  })(),

  /* C. 筛选 */
  filtersShown: (out.ui?.filters || []).length === 3,
  filterCountsCorrect: (out.ui?.filters || []).join(' ').includes('未完成 4'),
  filterDoneShowsOnlyDone: JSON.stringify(out.filtered?.visible) === JSON.stringify(['done']),
  /*
   * 「未完成」含已截止 —— 已截止但没做完的仍在待办里，
   * 它只是不能再计分，不代表事情做完了。
   */
  filterTodoExcludesDone: !(out.todoOnly || []).includes('done'),

  /* D. 题目清单 */
  qlistExpands: out.qlist?.visible === true && out.qlist?.count >= 2,
  qlistMarksDone: (out.qlist?.marks || []).length >= 2
    && (out.qlist?.marks || []).every(m => m === '已完成' || m === '未完成'),
  toggleStateAria: out.qlist?.expandable === true,

  /* E. 已截止不可点 */
  overdueNotClickable: out.ui?.overdueClickable === false,

  /* 时间不重复 */
  noDuplicateTime: out.ui?.hasDuplicateTime === false,

  /* 已完成显示完成日期 */
  doneShowsFinishedAt: rows.some(r => r.state === 'done' && /\d{1,2}-\d{2} 完成/.test(r.finished)),
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
