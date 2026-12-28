/**
 * 验证题库系统：6 个专题、每专题 10 题、可切换、进度更新、记忆选择。
 * 用法：node tools/check-bank.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { readFile, rm } from 'node:fs/promises';
import { ensureLogin } from './_login.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.BANK_PORT || 4711));

const requireHere = createRequire(import.meta.url);
let puppeteer = null;
try { puppeteer = requireHere('puppeteer'); } catch { /* 向上找 */ }
if (!puppeteer) {
  let dir = ROOT;
  for (let i = 0; i < 6 && !puppeteer; i++) {
    dir = path.dirname(dir);
    try { puppeteer = createRequire(path.join(dir, 'package.json'))('puppeteer'); } catch { /* 下一级 */ }
  }
}
if (!puppeteer) throw new Error('未找到 puppeteer');

await rm(path.join(ROOT, 'data-test', 'submissions.json'), { force: true });

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let browser;

async function main() {
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    try { if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) break; } catch { }
  }

  // 数据层校验
  const questions = JSON.parse(await readFile(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
  const topics = JSON.parse(await readFile(path.join(ROOT, 'public', 'data', 'topics.json'), 'utf8'));
  const solutions = JSON.parse(await readFile(path.join(ROOT, 'data', 'solutions.json'), 'utf8'));

  const out = {
    data: {
      topics: topics.length,
      questions: questions.length,
      tests: questions.reduce((n, q) => n + q.tests.length, 0),
      solutions: Object.keys(solutions).length,
      perTopic: topics.map(t => ({
        key: t.key,
        name: t.name,
        count: questions.filter(q => q.topic === t.key).length,
        levels: [...new Set(questions.filter(q => q.topic === t.key).map(q => q.level))],
      })),
      noSample: questions.filter(q => q.sampleInput === undefined || q.sampleOutput === undefined).length,
      leakedSolution: questions.some(q => 'solution' in q),
    },
  };

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await ensureLogin(page);
  if (await page.$('#termsGate:not([hidden])')) {
    await page.click('#termsAgree');
    await page.click('#termsAccept');
  }
  await page.waitForFunction(() => document.querySelectorAll('#topicBar .topic-tab').length > 0, { timeout: 15000 });
  await sleep(400);

  out.ui = await page.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll('#topicBar .topic-tab'));
    return {
      tabCount: tabs.length,
      tabNames: tabs.map(t => t.querySelector('.tt-name').textContent.trim()),
      tabCounts: tabs.map(t => t.querySelector('.tt-count').textContent.trim()),
      selected: tabs.findIndex(t => t.getAttribute('aria-selected') === 'true'),
      options: document.querySelectorAll('#qSelect option').length,
      firstTitle: document.getElementById('qTitle').textContent,
      chapter: document.getElementById('qChapter').textContent,
    };
  });

  // 切到第 4 个专题
  await page.evaluate(() => {
    document.querySelectorAll('#topicBar .topic-tab')[3].click();
  });
  await sleep(600);
  out.afterSwitch = await page.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll('#topicBar .topic-tab'));
    return {
      selected: tabs.findIndex(t => t.getAttribute('aria-selected') === 'true'),
      selectedName: tabs[3].querySelector('.tt-name').textContent.trim(),
      options: document.querySelectorAll('#qSelect option').length,
      firstTitle: document.getElementById('qTitle').textContent,
      storedTopic: localStorage.getItem('pyexam:v1:topic'),
    };
  });

  // 判题一次，看进度条是否更新
  const question = questions.find(q => q.title === out.afterSwitch.firstTitle);
  const solution = solutions[question?.id]?.python?.code;
  if (!solution) throw new Error('找不到当前题的 Python 参考解');
  await page.evaluate(async (id, code) => {
    const { setDraft } = await import('/js/state.js');
    const select = document.getElementById('qSelect');
    const previous = select.value;
    const other = [...select.options].find(option => option.value !== previous);
    if (!other) throw new Error('测试需要同一专题至少两道题');
    select.value = other.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    setDraft(id, 'python', code);
    select.value = previous;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, question.id, solution);
  await page.click('#judgeBtn');
  await page.waitForFunction(() => document.getElementById('stateBadge').textContent.includes('通过'), { timeout: 12000 });
  await sleep(800);

  out.progress = await page.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll('#topicBar .topic-tab'));
    return {
      counts: tabs.map(t => t.querySelector('.tt-count').textContent.trim()),
      firstSelectedBarWidth: tabs[3].querySelector('.tt-progress i').style.width,
    };
  });

  out.errors = errors;
  console.log(JSON.stringify(out, null, 1));
}

try {
  await main();
} catch (e) {
  console.error('FAIL:', e.message);
  console.error(log.split('\n').slice(-10).join('\n'));
  process.exitCode = 1;
} finally {
  await browser?.close();
  child.kill();
}
