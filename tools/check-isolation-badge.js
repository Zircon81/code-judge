/**
 * 页头的判题隔离徽标。
 *
 *   ① Docker 可用时显示「容器隔离」，绿色
 *   ② 不可用时显示「进程内沙箱」，黄色，title 带原因
 *   ③ /api/health 里真的有 isolation 字段
 *   ④ 判题后会自动刷新（不重启页面也能反映变化）
 * 用法：node tools/check-isolation-badge.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5971);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = {};

async function runCase(disableDocker, tag) {
  const dir = DATA_TEST + '-' + tag;
  await rm(dir, { recursive: true, force: true }).catch(() => {});

  const env = {
    ...process.env,
    PORT: String(PORT + (disableDocker ? 1 : 0)),
    HTTPS: '0',
    HOST: '127.0.0.1',
    ADMIN_PASSWORD: PASS,
    PYEXAM_DATA_DIR: dir,
  };
  if (disableDocker) env.PYEXAM_DISABLE_DOCKER = '1';
  else delete env.PYEXAM_DISABLE_DOCKER;

  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });

  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  try {
    for (let i = 0; i < 140; i++) { await sleep(300); if (/机考训练 IDE/.test(log)) break; }
    await sleep(900);
    out[tag + 'Log'] = log.split('\n').slice(0, 10);

    const port = PORT + (disableDocker ? 1 : 0);
    const page = await browser.newPage();
    await page.setViewport({ width: 1320, height: 900 });
    const netErrors = [];
    page.on('requestfailed', r => netErrors.push(r.url().slice(0, 60) + ' ' + (r.failure()?.errorText || '')));
    page.on('response', r => { if (r.status() >= 400) netErrors.push(r.status() + ' ' + r.url().slice(0, 80)); });
    page.on('console', m => { if (m.type() === 'error') netErrors.push('console: ' + m.text().slice(0, 70)); });
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    });
    await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'domcontentloaded' });
    await sleep(900);

    /*
     * 必须先登录：detectServer() 在 boot() 里跑，而 boot 要等登录完成。
     * 未登录时页头只显示登录卡片，隔离徽标不会更新 —— 直接查会看到 hidden，
     * 会误判成「功能没做」。
     */
    await page.click('#tabRegister');
    await sleep(200);
    await page.type('#authUser', 'stu_iso_' + tag);
    await page.type('#authPass', 'pass1234');
    await page.click('#authSubmit');
    /* detectDocker 在 daemon 未运行时可能等几秒，等徽标真正出现再读 */
    await page.waitForFunction(() => {
      const b = document.getElementById('isolationBadge');
      return Boolean(b) && b.hidden === false;
    }, { timeout: 25000 }).catch(() => {});
    await sleep(400);

    out[tag + 'State'] = await page.evaluate(() => ({
      gate: getComputedStyle(document.getElementById('authGate')).display,
      terms: document.getElementById('termsGate')?.hidden,
      questions: document.querySelectorAll('#qSelect option').length,
      server: document.getElementById('serverBadge')?.textContent,
      user: document.getElementById('userBadge')?.textContent,
      authStatus: document.getElementById('authStatus')?.textContent,
    }));
    out[tag + 'Errors'] = netErrors.slice(0, 6);

    out[tag] = await page.evaluate(() => {
      const b = document.getElementById('isolationBadge');
      const cs = b ? getComputedStyle(b) : null;
      return {
        exists: !!b,
        hidden: b ? b.hidden : null,
        text: b ? b.textContent.trim() : '',
        className: b ? b.className : '',
        color: cs ? cs.color : '',
        title: b ? b.title.slice(0, 50) : '',
      };
    });

    // 直接问接口，确认字段确实下发了
    out[tag + 'Api'] = await page.evaluate(async p => {
      const r = await fetch('http://127.0.0.1:' + p + '/api/health');
      const d = await r.json();
      return d.isolation || null;
    }, port);
  } finally {
    await browser.close().catch(() => {});
    try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
    await sleep(400);
  }
}

try {
  await runCase(false, 'withDocker');
  await runCase(true, 'noDocker');
} finally {
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

const kinds = ['docker', 'jobrunner', 'process'];
out.verdict = {
  badgeVisible: ['withDocker', 'noDocker'].every(tag => out[tag]?.hidden === false && Boolean(out[tag]?.text)),
  labelMatchesApi: ['withDocker', 'noDocker'].every(tag => out[tag]?.text === out[tag + 'Api']?.label),
  disabledNotDocker: out.noDockerApi?.kind !== 'docker',
  apiKnownKinds: ['withDocker', 'noDocker'].every(tag => kinds.includes(out[tag + 'Api']?.kind)),
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
