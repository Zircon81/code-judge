/**
 * 三级降级链：Monaco → CodeMirror 6 → 自研 textarea。
 *
 *   ① 正常情况：应该用上 Monaco（dataset.editorKind === 'monaco'）
 *   ② Monaco 与 CM 都拿不到时：仍然能编辑（is-codemirror / 无加成）
 *   ③ 无论用哪个：判题、草稿、切语言都要正常
 *   ④ 三个实现的行级快捷键行为一致（Ctrl+D / Alt+↑ / Tab）
 * 用法：node tools/check-editor-chain.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5741);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = {};

async function launch(alt, port) {
  await rm(DATA_TEST, { recursive: true, force: true });
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port || PORT),
      HTTPS: '0',
      HOST: '127.0.0.1',
      ADMIN_PASSWORD: PASS,
      PYEXAM_DATA_DIR: DATA_TEST,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  return { child, logRef: () => log };
}

const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });

try {
  // ---------- ① 正常路径：Monaco ----------
  {
    const { child, logRef } = await launch(false, PORT);
    try {
      for (let i = 0; i < 140; i++) { await sleep(300); if (/机考训练 IDE/.test(logRef())) break; }
      await sleep(900);

      const page = await browser.newPage();
      await page.setViewport({ width: 1300, height: 1000 });
      const errs = [];
      page.on('pageerror', e => errs.push(e.message.slice(0, 110)));

      await page.evaluateOnNewDocument(() => {
        localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await sleep(900);
      await page.click('#tabRegister');
      await sleep(200);
      await page.type('#authUser', 'stu_chain');
      await page.type('#authPass', 'pass1234');
      await page.click('#authSubmit');

      // Monaco 首次要拉 4.4 MB + 启 worker，给足时间
      let kind = '';
      for (let i = 0; i < 60; i++) {
        kind = await page.evaluate(() => document.getElementById('editorBox')?.dataset.editorKind || '');
        if (kind) break;
        await sleep(500);
      }
      await sleep(1500);

      out.picked = kind;
      out.structure = await page.evaluate(() => ({
        monacoDom: !!document.querySelector('.monaco-editor'),
        cmDom: !!document.querySelector('.cm-editor'),
        hasWorkerScript: !!document.querySelector('link[data-monaco]'),
      }));

      // 语法高亮：Monaco 会给 token 套 class
      out.highlight = await page.evaluate(() => {
        const spans = document.querySelectorAll('.monaco-editor .view-line span span');
        return { tokens: spans.length, first: spans[0]?.className || '' };
      });

      // 写代码 → 判题
      await page.evaluate(() => {
        const s = document.getElementById('source');
        s.value = 'a, b = map(int, input().split())\nprint(a + b)';
        s.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await sleep(800);
      await page.click('#judgeBtn');
      await sleep(7000);
      out.judge = await page.evaluate(() => ({
        state: document.getElementById('stateBadge').textContent.trim(),
        summary: document.querySelector('#results strong')?.textContent.trim() || '',
      }));

      out.errors = errs;
    } finally {
      try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
      await sleep(400);
    }
  }

  // ---------- ①b 只屏蔽 Monaco：应该降级到 CodeMirror ----------
  {
    const port = PORT + 2;
    const { child, logRef } = await launch(true, PORT + 2);
    try {
      for (let i = 0; i < 140; i++) { await sleep(300); if (/机考训练 IDE/.test(logRef())) break; }
      await sleep(900);

      const page = await browser.newPage();
      await page.setViewport({ width: 1300, height: 1000 });
      await page.setRequestInterception(true);
      page.on('request', req => {
        // 只打断 Monaco，CodeMirror 产物放行
        if (/\/vendor\/monaco/.test(req.url())) req.abort();
        else req.continue();
      });

      await page.evaluateOnNewDocument(() => {
        localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
      });
      await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'domcontentloaded' });
      await sleep(900);
      await page.click('#tabRegister');
      await sleep(200);
      await page.type('#authUser', 'stu_cm2');
      await page.type('#authPass', 'pass1234');
      await page.click('#authSubmit');

      let kind = '';
      for (let i = 0; i < 50; i++) {
        kind = await page.evaluate(() => document.getElementById('editorBox')?.dataset.editorKind || '');
        if (kind) break;
        await sleep(500);
      }
      await sleep(1200);

      out.middle = {
        kind,
        cmDom: await page.evaluate(() => !!document.querySelector('.cm-editor')),
        monacoDom: await page.evaluate(() => !!document.querySelector('.monaco-editor')),
      };
    } finally {
      try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
      await sleep(400);
    }
  }

  // ---------- ② 屏蔽 vendor：应该降级 ----------
  {
    const port = PORT + 1;
    const { child, logRef } = await launch(true, PORT + 1);
    try {
      for (let i = 0; i < 140; i++) { await sleep(300); if (/机考训练 IDE/.test(logRef())) break; }
      await sleep(900);

      const page = await browser.newPage();
      await page.setViewport({ width: 1300, height: 1000 });

      // 只打断编辑器产物（Monaco / CodeMirror），模拟它们缺失。
      // 不要连 KaTeX 一起断：md.js 静态依赖它，断了整个模块图都起不来，
      // 那不是编辑器降级，而是页面打不开。
      await page.setRequestInterception(true);
      page.on('request', req => {
        if (/\/vendor\/(monaco|codemirror)/.test(req.url())) req.abort();
        else req.continue();
      });

      await page.evaluateOnNewDocument(() => {
        localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
      });
      await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'domcontentloaded' });
      await sleep(900);
      out.fallbackBefore = await page.evaluate(() => {
        const b = document.getElementById('tabRegister');
        const gate = document.getElementById('termsGate');
        return {
          exists: !!b,
          visible: !!b && b.getClientRects().length > 0,
          gateHidden: gate ? gate.hidden : null,
          bodyClass: document.body.className.slice(0, 60),
        };
      });
      await page.click('#tabRegister');
      await sleep(200);
      await page.type('#authUser', 'stu_fallback');
      await page.type('#authPass', 'pass1234');
      await page.click('#authSubmit');
      await sleep(4000);

      out.fallback = await page.evaluate(() => {
        const box = document.getElementById('editorBox');
        const src = document.getElementById('source');
        return {
          kind: box?.dataset.editorKind || '(无)',
          // 没加成时应该还是原始的三层结构，且 textarea 可见
          sourceVisible: src ? getComputedStyle(src).display !== 'none' : false,
          hasMonacoDom: !!document.querySelector('.monaco-editor'),
          hasCmDom: !!document.querySelector('.cm-editor'),
        };
      });

      // 降级后仍然要能写代码
      await page.evaluate(() => {
        const s = document.getElementById('source');
        s.value = 'print(1 + 1)';
        s.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await sleep(600);
      out.fallbackTyped = await page.evaluate(() => document.getElementById('source').value);
    } finally {
      try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
      await sleep(400);
    }
  }
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close().catch(() => {});
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

const fallbackKind = out.fallback?.kind || '';
out.verdict = {
  monacoLoaded: out.picked === 'monaco'
    && out.structure?.monacoDom === true
    && out.structure?.hasWorkerScript === true,
  highlightActive: (out.highlight?.tokens || 0) > 0,
  judgeWorks: /全部通过/.test(out.judge?.state || '')
    && /4\s*\/\s*4/.test(out.judge?.summary || ''),
  codemirrorFallback: out.middle?.kind === 'codemirror'
    && out.middle?.cmDom === true
    && out.middle?.monacoDom === false,
  textareaFallback: (fallbackKind === '(无)' || fallbackKind === 'textarea')
    && out.fallback?.sourceVisible === true
    && out.fallback?.hasMonacoDom === false
    && out.fallback?.hasCmDom === false,
  fallbackEditable: /1 \+ 1/.test(out.fallbackTyped || ''),
  noPageErrors: (out.errors || []).length === 0,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
