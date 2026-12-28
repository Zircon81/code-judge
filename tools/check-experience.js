// Slow-network checks run against a fresh, isolated copy of the catalog.
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9790 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = fs.mkdtempSync(path.join(tmpdir(), 'judge-loading-'));
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));


fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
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

let browser;

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  }).then(r => r.json());

  for (const id of ['b01','BASICS-INTEGER-SUM','basics-integer-sum']) {
    const res = await fetch(BASE + '/api/questions/' + id, {headers:{Authorization:'Bearer ' + login.token}});
    assert.equal(res.status,200);
    const question = await res.json();
    assert.equal(question.id,'b01');
    assert.equal(question.questionCode,'BASICS-INTEGER-SUM');
  }
  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();


  const paths = [];
  const errors = [];
  let failBank = true;
  page.setDefaultTimeout(9000);
  await page.setViewport({width:1360,height:700});
  await page.setRequestInterception(true);
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', async req => {
    const path = new URL(req.url()).pathname;
    paths.push(path);
    if (['/api/questions','/api/admin/questions','/api/admin/overview'].includes(path)) await sleep(600);
    if (path === '/api/admin/questions' && failBank) {
      failBank = false;
      return req.respond({status:503,contentType:'application/json',body:'{}'});
    }
    await req.continue();
  });
  const go = path => page.goto(BASE + path,{waitUntil:'domcontentloaded'});
  const visible = selector => page.waitForSelector(selector,{visible:true});
  await go('/');
  await visible('#authGate');
  assert(!paths.some(p => /[/]monaco[.]js|[/]katex[.]js|^[/]api[/]questions$/.test(p)));
  await page.evaluate(t => {
    localStorage.setItem('pyexam:terms', JSON.stringify({version:'1.4',at:Date.now()}));
    sessionStorage.setItem('pyexam_token',t);
  },login.token);
  await go('/');
  await visible('.q-card .ux-start');
  await visible('#qTitle');
  await page.waitForFunction(() => document.querySelector('#qTitle').textContent && !document.querySelector('.ux-start'));
  await sleep(900);
  assert(!paths.includes('/api/submissions'), 'history fetched before viewport');
  await page.click('#quickJump');
  await visible('.ux-jump[open]');
  await page.type('.ux-jump input','b02');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#qTitle').textContent.includes('摄氏'));
  assert.equal(await page.$eval('#questionCode', el=>el.textContent),'BASICS-CELSIUS-TO-FAHRENHEIT');
  const levels = await page.$$eval('#qSelect option', opts =>
    opts.map(opt => Number(opt.textContent.match(/(\d+)%/)?.[1])).filter(Number.isFinite));
  assert(levels.length >= 30);
  assert.deepEqual(levels, [...levels].sort((a,b) => a-b));
  const statement = selector => page.$eval(selector, el =>
    [...el.querySelectorAll('.statement-heading, .q-preview-text')].map(node =>
      node.textContent.replace(/[\u200b-\u200d]/g, '')));
  const studentStatement = await statement('#questionStatement');
  assert(studentStatement.includes('数据范围'));
  await page.evaluate(() => document.querySelector('#historyCard').scrollIntoView());
  await page.waitForFunction(() => performance.getEntriesByType('resource').some(e => e.name.includes('/api/submissions?')));
  console.log('student skeleton, deferred assets, search and viewport history passed');
  paths.length = 0;
  await go('/admin.html');
  await visible('#adminMain > .ux-load');
  await page.waitForFunction(() => !document.querySelector('#adminMain > .ux-load') && document.querySelector('#userBadge').textContent.includes('administrator'));
  assert(paths.includes('/api/admin/overview'));
  assert(!paths.some(p => /^[/]api[/]admin[/](questions|users|submissions|exams|leaderboard)/.test(p)), paths.join(','));
  await page.keyboard.down('Control');
  await page.keyboard.press('k');
  await page.keyboard.up('Control');
  await visible('.ux-jump[open]');
  await page.type('.ux-jump input','题库');
  await page.keyboard.press('Enter');
  await visible('#adminMain > .ux-load');
  await visible('#questionBank .ux-retry button');
  await page.click('#questionBank .ux-retry button');
  await visible('.bank-edit');
  assert.equal(paths.filter(p => p === '/api/admin/questions').length,2);
  await page.click('#qTable tbody tr:nth-child(2) .bank-edit');
  await page.waitForFunction(() => document.querySelector('#editPick').value === 'b02' && document.querySelector('#editTitle').value.includes('摄氏'));
  await visible('#editTitle');
  await page.click('#editProof summary');
  await visible('#proofBody .statement-heading');
  assert.deepEqual(await statement('#proofBody'), studentStatement);
  await page.evaluate(() => {
    for (const [key,value] of Object.entries({
      editType:'温度换算', editModel:'保留精度', editExplanation:'零度对应三十二度',
      editInputFormat:'输入摄氏温度', editOutputFormat:'输出华氏温度', editLimits:'0 ≤ x ≤ 100',
      editSampleInput:'  0  ',
    })) {
      const el = document.getElementById(key);
      el.value = value;
      el.dispatchEvent(new Event('input',{bubbles:true}));
    }
    document.getElementById('editPublished').checked = false;
  });
  await page.waitForFunction(() => document.querySelector('#proofBody').textContent.includes('零度对应三十二度'));
  const proof = await statement('#proofBody');
  assert(proof.includes('  0  '));
  await page.click('#editSave');
  await visible('#editStatus.ok');
  await page.click('#returnBank');
  await page.type('#qFilter','温度换算 basics-celsius-to-fahrenheit');
  await visible('.q-title-btn');
  await page.click('.q-title-btn');
  await visible('#qPreviewBody .statement');
  assert.deepEqual(await statement('#qPreviewBody .statement'),proof);
  await page.click('#bankEdit');
  await visible('#editTitle');
  assert.equal(await page.$eval('#editType',el => el.value),'温度换算');
  await page.setViewport({width:390,height:840});
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  await page.waitForFunction(() => {
    const button = document.getElementById('quickJump');
    const {left,top,width,height} = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });
  await page.click('#quickJump');
  await visible('.ux-jump[open]');
  assert(await page.evaluate(() => {
    const box = document.querySelector('.ux-jump').getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
  }));
  await page.keyboard.press('Escape');
  await page.waitForSelector('.ux-jump', {hidden:true});
  assert.deepEqual(errors,[]);
  console.log('admin lazy views, shortcut, retry and editor passed');
} finally {
  await browser?.close();
  child.kill();
  await sleep(350);
  fs.rmSync(DATA_TEST,{recursive:true,force:true});
}
