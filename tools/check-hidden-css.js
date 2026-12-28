/**
 * 反向验证：去掉 [hidden] 兜底规则后，登录卡片是否真的还挡在前面。
 * 目的：确认「.auth-gate{display:flex} 让 hidden 失效」这个判断成立，
 * 而不是又修了一个不相关的地方。
 * 用法：node tools/check-hidden-css.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { readFile, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSS = path.join(ROOT, 'public', 'css', 'base.css');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.HIDDEN_PORT || 4891));
const BASE = `https://127.0.0.1:${PORT}`;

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

const sleep = ms => new Promise(r => setTimeout(r, ms));
const original = await readFile(CSS, 'utf8');

await rm(path.join(ROOT, 'data-test', 'users.json'), { force: true });
await rm(path.join(ROOT, 'data-test', 'submissions.json'), { force: true });

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });

/** 登录一次，返回 gate 的真实可见性与属性值，两者应一致才对。 */
async function measure(label) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await sleep(1000);
  await page.type('#authUser', 'administrator');
  await page.type('#authPass', 'test-admin-pass');
  await page.click('#authSubmit');
  await sleep(2500);

  const snap = await page.evaluate(() => {
    const gate = document.getElementById('authGate');
    return {
      hiddenAttr: gate.hidden,
      display: getComputedStyle(gate).display,
      // 元素中心点是否真的被它盖住：用 elementFromPoint 探一下
      coversCenter: document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)?.closest('#authGate') !== null,
      qOptions: document.querySelectorAll('#qSelect option').length,
    };
  });
  await page.close();
  out[label] = snap;
  return snap;
}

try {
  for (let i = 0; i < 90; i++) {
    await sleep(300);
    if (/机考训练/.test(log)) break;
    if (child.exitCode !== null) break;
  }
  await sleep(700);

  // ① 有兜底规则
  await measure('withRule');

  // ② 临时去掉兜底规则，重启让静态文件重新读取
  const stripped = original.replace(/\/\* -+ hidden 属性兜底[\s\S]*?\n\}\n/, '');
  if (stripped === original) {
    out.stripFailed = true;
  } else {
    await writeFile(CSS, stripped, 'utf8');
    await sleep(200);
    await measure('withoutRule');
  }
} catch (e) {
  out.fatal = e.message;
} finally {
  await writeFile(CSS, original, 'utf8');   // 无论如何都恢复
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  for (const f of ['users.json', 'submissions.json']) {
    await rm(path.join(ROOT, 'data-test', f), { force: true });
  }
}

console.log(JSON.stringify(out, null, 1));
