/**
 * 卷子里的「换一道」。
 *
 * 要点：
 *   · 换了之后卷子题数不变（不能换一道少一道）
 *   · 换掉的题确实不在了，新题确实进来了
 *   · 位置不变（换的是第 1 道，新题也该在第 1 道）
 *   · 卷子顺序 state.selfPaper.ids 跟着更新，否则位置标签会说谎
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (6520 + Math.floor(Math.random() * 60));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  const alt = path.join(ROOT, 'data', f);
  const from = fs.existsSync(src) ? src : alt;
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(DATA_TEST, f));
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let browser = null;
const out = {};

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1360, height: 940 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);

  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'swap_' + Math.random().toString(36).slice(2, 6));
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(7500);

  /* 先组一套卷子：点按钮 → 预览 → 确认进入 */
  await page.evaluate(() => document.getElementById('mockPaperBtn').click());
  await page.waitForSelector('#paperOptsGo',{visible:true});await page.click('#paperOptsGo');
  await sleep(1500);
  await page.waitForSelector('#ppStart',{visible:true,timeout:30000});await page.click('#ppStart');
  await sleep(1800);

  out.before = await page.evaluate(() => ({
    // 标签由文字 + 进度条 + 计数组成，取 .spt-text 才是「真题 1 / 6」
    tag: (document.querySelector('#selfPaperTag .spt-text')?.textContent || '').trim(),
    qTitle: (document.getElementById('qTitle')?.textContent || '').trim(),
    swapVisible: !(document.getElementById('swapQuestionBtn')?.hidden ?? true),
    count: document.querySelectorAll('#qList > *').length,
    paperIds: (window.__paperIds || null),
  }));

  await page.evaluate(() => document.getElementById('swapQuestionBtn').click());
  await sleep(2600);

  out.after = await page.evaluate(() => ({
    // 标签由文字 + 进度条 + 计数组成，取 .spt-text 才是「真题 1 / 6」
    tag: (document.querySelector('#selfPaperTag .spt-text')?.textContent || '').trim(),
    qTitle: (document.getElementById('qTitle')?.textContent || '').trim(),
    status: (document.getElementById('stateBadge')?.textContent || '').trim().slice(0, 50),
    swapVisible: !(document.getElementById('swapQuestionBtn')?.hidden ?? true),
  }));

  /* 直接从接口再验一遍：卷子题号是否真的变了、长度是否不变 */
  out.api = await page.evaluate(async () => {
    const token = sessionStorage.getItem('pyexam_token') || '';
    const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) };

    const mk = async () => (await (await fetch('/api/practice/paper', {
      method: 'POST', headers, body: JSON.stringify({ mode: 'mock', size: 6 }),
    })).json());

    const paper = await mk();
    const ids = paper.questions.map(q => q.id);

    const r = await (await fetch('/api/practice/replace', {
      method: 'POST', headers, body: JSON.stringify({ ids, targetId: ids[0] }),
    })).json();

    return {
      ok: r.ok,
      from: r.from,
      to: r.question?.id,
      sameLength: Array.isArray(r.questionIds) && r.questionIds.length === ids.length,
      oldGone: Array.isArray(r.questionIds) && !r.questionIds.includes(ids[0]),
      positionKept: r.questionIds?.[0] === r.question?.id,
      noDup: Array.isArray(r.questionIds) && new Set(r.questionIds).size === r.questionIds.length,
    };
  });

  out.verdict = {
    swapVisibleInPaper: out.before.swapVisible === true,
    /* 题名换了 */
    titleChanged: out.before.qTitle !== out.after.qTitle
      && !!out.after.qTitle,
    /* 位置标签还在，说明卷子没散 */
    tagKept: /^真题\s+1\s*\/\s*6$/.test(out.after.tag || ''),
    hasFeedback: /已换成/.test(out.after.status || ''),

    apiWorks: out.api.ok === true
      && out.api.sameLength
      && out.api.oldGone
      && out.api.positionKept
      && out.api.noDup,
  };
  out.verdict.allOk = Object.values(out.verdict).every(Boolean);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

console.log(JSON.stringify(out, null, 1));
if (!out.verdict?.allOk) process.exitCode = 1;
