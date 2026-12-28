/**
 * 验证右上角两个徽标在三种服务端状态下都说得对：
 *   ① 服务端在线且有 Python   ② 服务端在线但无 Python   ③ 服务端完全离线
 * 后两种情况用请求拦截模拟，不需要真的拆掉 Python。
 * 用法：node tools/check-badges.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.BADGE_PORT || 4592));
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

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function probe(browser, scenario, handler, token) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(value=>{localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()}));sessionStorage.setItem('pyexam_token',value);},token);
  if (handler) {
    await page.setRequestInterception(true);
    page.on('request', req => {
      // handler 是「返回响应描述的函数」，这里要调用它；
      // 直接把它当对象交给 respond() 会发出一份 200 + 空 body 的响应。
      if (req.url().includes('/api/health')) return req.respond(handler());
      req.continue();
    });
  }
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#serverBadge');
  await page.waitForFunction(()=>/服务端在线|服务端离线/.test(document.getElementById('serverBadge')?.textContent||''),{timeout:20000});
  // 等服务端探测那一轮跑完
  await page.waitForFunction(
    () => !document.getElementById('runtimeBadge').textContent.includes('内核未就绪'),
    { timeout: 8000 }
  ).catch(() => {});
  const result = await page.evaluate(async () => {
    // 顺带探一次真实的 /api/health，确认拦截是否生效
    let apiProbe = null;
    try {
      const res = await fetch('/api/health');
      apiProbe = { status: res.status, body: (await res.text()).slice(0, 80) };
    } catch (e) {
      apiProbe = { error: String(e && e.message || e) };
    }
    return {
      server: document.getElementById('serverBadge').textContent,
      serverClass: document.getElementById('serverBadge').className,
      runtime: document.getElementById('runtimeBadge').textContent,
      runtimeClass: document.getElementById('runtimeBadge').className,
      apiProbe,
    };
  });
  await page.close();
  return { scenario, ...result };
}

let browser;
async function main() {
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
  const login=await fetch(BASE+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'administrator',password:'test-admin-pass'})}).then(r=>r.json());
  if(!login.token)throw Error('测试账号登录失败');
  const fullHealth=await fetch(BASE+'/api/health').then(r=>r.json());
  const rows = [];

  rows.push(await probe(browser, '① 在线 + 有 Python', null,login.token));

  rows.push(await probe(browser, '② 在线但无 Python', req => ({
    status: 200,
    contentType: 'application/json',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify({...fullHealth,python:null,pythonCmd:null}),
  }),login.token));

  rows.push(await probe(browser, '③ 服务端离线', req => ({
    status: 503,
    contentType: 'application/json',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify({ error: 'offline' }),
  }),login.token));

  console.log(JSON.stringify(rows, null, 1));
  if(!/服务端在线/.test(rows[0].server)||!/无 Python/.test(rows[1].server)||!/离线/.test(rows[2].server))process.exitCode=1;
  await browser.close();
}

try {
  await main();
} catch (e) {
  console.error('FAIL:', e.message);process.exitCode=1;
  console.error(log.split('\n').slice(-8).join('\n'));
} finally {
  await browser?.close().catch(()=>{});
  child.kill();
}
