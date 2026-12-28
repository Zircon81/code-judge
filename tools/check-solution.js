/**
 * 参考答案的可见性：
 *   ① 练习模式：没通过也能直接看（学习优先）
 *   ② 界面：展开折叠区即加载代码
 *   ③ 考试模式：接口一律 403
 * 用法：node tools/check-solution.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { readFile, rm } from 'node:fs/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.SOLUTION_PORT || 4602));
const BASE = 'http://127.0.0.1:' + PORT;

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

// 干净起点：没有历史，确保"未通过"是真的没通过
await rm(path.join(ROOT, 'data-test', 'submissions.json'), { force: true });
await rm(path.join(ROOT, 'data-test', 'exam.json'), { force: true });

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
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { }
  }

  const out = {};
  const login=await fetch(BASE+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'administrator',password:'test-admin-pass'})}).then(r=>r.json());
  const student=await fetch(BASE+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'solution_t',password:'pass1234'})}).then(r=>r.json());
  if(!login.token||!student.token)throw Error('测试账号登录失败');
  const studentHeaders={Authorization:'Bearer '+student.token};
  const adminHeaders={Authorization:'Bearer '+login.token,'Content-Type':'application/json'};

  // 数据层
  const publicJson = JSON.parse(await readFile(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
  out.publicQuestions = {
    count: publicJson.length,
    anyHasSolution: publicJson.some(q => 'solution' in q),
  };
  out.staticLeak = { status: (await fetch(BASE + '/data/solutions.json')).status };

  const stats = await (await fetch(BASE + '/api/stats',{headers:studentHeaders})).json();
  out.notSolvedYet = stats.byQuestion?.b01 ? !!stats.byQuestion.b01.solved : false;

  // ① 练习模式，未通过也能看
  const sol = await fetch(BASE + '/api/solution/b01',{headers:studentHeaders});
  const body = await sol.json();
  out.practice = {
    status: sol.status,
    hasCode: typeof body.code === 'string',
    codeLen: body.code ? body.code.length : 0,
    complexity: body.complexity || '',
  };

  // ③ 考试模式一律拒绝
  await fetch(BASE + '/api/exam/start', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ title: '答案可见性测试', durationMs: 10 * 60 * 1000, questionIds: ['b01'] }),
  });
  const blocked = await fetch(BASE + '/api/solution/b01',{headers:studentHeaders});
  const blockedBody = await blocked.json();
  out.exam = { status: blocked.status, error: blockedBody.error };

  // ② 界面（考试已结束，回到练习模式）
  await fetch(BASE + '/api/exam/end', { method: 'POST',headers:adminHeaders });
  await rm(path.join(ROOT, 'data-test', 'submissions.json'), { force: true });

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(token=>{localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()}));sessionStorage.setItem('pyexam_token',token);},student.token);
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('dialog', d => d.accept());

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('#qSelect option').length > 0, { timeout: 15000 });
  await page.waitForFunction(() => !document.getElementById('runtimeBadge').textContent.includes('内核未就绪'), { timeout: 8000 }).catch(() => { });
  await sleep(400);

  out.uiBefore = await page.evaluate(() => ({
    lockVisible: getComputedStyle(document.getElementById('solutionLock')).display !== 'none',
    contentHidden: (getComputedStyle(document.getElementById('solutionContent')).display === 'none'),
    lockText: document.getElementById('solutionLock').textContent.trim().slice(0, 40),
  }));

  // 展开 → 应直接加载出代码（这道题从未提交过）
  await page.evaluate(() => { document.getElementById('solutionBox').open = true; });
  await sleep(1200);

  out.uiExpanded = await page.evaluate(() => ({
    lockVisible: getComputedStyle(document.getElementById('solutionLock')).display !== 'none',
    contentHidden: (getComputedStyle(document.getElementById('solutionContent')).display === 'none'),
    codeLines: document.getElementById('solutionCode').textContent.split('\n').length,
    meta: document.getElementById('solutionMeta').textContent,
    status: document.getElementById('solutionStatus').textContent,
  }));

  await page.click('#solutionFill');
  await sleep(300);
  out.uiFill = await page.evaluate(() => ({
    editorHead: document.getElementById('source').value.split('\n')[0],
    status: document.getElementById('solutionStatus').textContent,
  }));

  // 切到另一题再看一次，确认不是只对第一题生效
  await page.evaluate(() => {
    const s = document.getElementById('qSelect');
    s.value = '2';
    s.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(400);
  await page.evaluate(() => { document.getElementById('solutionBox').open = true; });
  await sleep(1200);
  out.uiOtherQuestion = await page.evaluate(() => ({
    title: document.getElementById('qTitle').textContent,
    contentHidden: (getComputedStyle(document.getElementById('solutionContent')).display === 'none'),
    codeLines: document.getElementById('solutionCode').textContent.split('\n').length,
  }));

  out.errors = errors;
  console.log(JSON.stringify(out, null, 1));
  if(out.practice.status!==200||!out.practice.hasCode||out.exam.status!==403||out.uiExpanded.contentHidden||out.uiExpanded.codeLines<1)process.exitCode=1;
  await browser.close();
}

try {
  await main();
} catch (e) {
  console.error('FAIL:', e.message);
  console.error(log.split('\n').slice(-10).join('\n'));
} finally {
  await browser?.close().catch(()=>{});
  child.kill();
  await sleep(300);
  await rm(path.join(ROOT, 'data-test', 'exam.json'), { force: true });
}
