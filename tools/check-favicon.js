/**
 * 验证图标：/favicon.svg 可取、/favicon.ico 重定向、页面不再产生 favicon 404。
 * 用法：node tools/check-favicon.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.FAVICON_PORT || 4591));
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

async function main() {
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { }
  }

  const out = {};

  const svg = await fetch(BASE + '/favicon.svg');
  const svgText = await svg.text();
  out.svg = {
    status: svg.status,
    type: svg.headers.get('content-type'),
    bytes: svgText.length,
    isSvg: svgText.trimStart().startsWith('<svg'),
  };

  const ico = await fetch(BASE + '/favicon.ico', { redirect: 'manual' });
  out.ico = {
    status: ico.status,
    location: ico.headers.get('location'),
  };

  // 跟随重定向应最终拿到 SVG
  const followed = await fetch(BASE + '/favicon.ico');
  out.icoFollowed = {
    status: followed.status,
    type: followed.headers.get('content-type'),
    isSvg: (await followed.text()).trimStart().startsWith('<svg'),
  };

  const page = await fetch(BASE + '/');
  const html = await page.text();
  out.page = {
    status: page.status,
    hasIconLink: /<link[^>]+rel="icon"[^>]+favicon\.svg/.test(html),
  };

  // 浏览器层面：控制台不应再出现 favicon 404
  if (puppeteer) {
    const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
    const tab = await browser.newPage();
    const failures = [];
    tab.on('requestfailed', r => { if (r.url().includes('favicon')) failures.push(r.url()); });
    tab.on('response', res => {
      if (res.url().includes('favicon') && res.status() >= 400) failures.push(res.url() + ' ' + res.status());
    });
    await tab.goto(BASE + '/', { waitUntil: 'networkidle2' });
    await sleep(800);
    out.browser = {
      faviconFailures: failures,
      iconHref: await tab.evaluate(() => {
        const link = document.querySelector('link[rel="icon"]');
        return link ? link.href.replace(location.origin, '') : null;
      }),
    };
    await browser.close();
  } else {
    out.browser = 'puppeteer 不可用，跳过浏览器层面检查';
  }

  console.log(JSON.stringify(out, null, 1));
}

try {
  await main();
} catch (e) {
  console.error('FAIL:', e.message);
  console.error(log.split('\n').slice(-8).join('\n'));
} finally {
  child.kill();
}
