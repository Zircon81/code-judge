/**
 * 切换技术栈后，「编辑器内容」与「参考答案」必须跟着变。
 *
 * 修复前的问题：标题写着 main.c，编辑器里是 Python 代码，参考答案也是 Python 版。
 *
 *   ① 切到 C：文件名 main.c、编辑器是 C 骨架、答案区是 C 实现
 *   ② 在 C 下写的代码，切走再切回还在
 *   ③ 切回 Python：编辑器恢复 Python 内容、答案恢复 Python 版
 * 用法：node tools/check-lang-switch.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5491);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

await rm(DATA_TEST, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
try {
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 950 });
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon') && !m.text().includes('403')) errs.push('console: ' + m.text()); });

  /* 条款闸门盖在登录卡片之上，不先同意则注册点击不生效 */
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_switch');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(3000);

  const snap = () => page.evaluate(() => {
    const src = document.getElementById('source').value;
    const solBox = document.getElementById('solutionBox');
    // 答案代码渲染在 #solutionCode（renderSolution 的目标）
    const solCode = document.getElementById('solutionCode');
    const solText = solCode ? solCode.textContent : '';
    const contentVisible = !document.getElementById('solutionContent')?.hidden;

    return {
      lang: document.getElementById('langSelect').value,
      fileName: document.getElementById('editorFileName').textContent,
      editorHead: src.split('\n').find(l => l.trim())?.trim().slice(0, 38) || '(空)',
      editorIsPython: /^\s*(a, b|import |print\()/.test(src) && !/#include/.test(src),
      editorIsC: /#include\s*<stdio\.h>|#include\s*<iostream>/.test(src),
      solutionOpen: solBox.open,
      solutionVisible: contentVisible,
      solutionHead: solText.split('\n').find(l => l.trim())?.trim().slice(0, 38) || '(空)',
      solutionIsPython: /map\(int|print\(/.test(solText) && !/#include/.test(solText),
      solutionIsC: /#include\s*</.test(solText),
    };
  });

  // 真实点击打开折叠区：直接设 open 不会触发 toggle，懒加载不会跑
  await page.evaluate(() => {
    const summary = document.querySelector('#solutionBox > summary');
    if (summary) summary.click();
  });
  await sleep(1800);
  out.pythonInitial = await snap();

  // ① 切到 C
  await page.select('#langSelect', 'c');
  await sleep(1500);
  out.afterSwitchToC = await snap();

  // ② 在 C 下写点东西，切走再切回。
  // 用真实键盘输入：直接赋 textarea.value 会绕过编辑器自己的 input 处理，
  // 测出来的“草稿丢失”可能只是测试方式的问题。
  // 按当前生效的编辑器选可点击区域：Monaco / CodeMirror / textarea
  const editorSelector = await page.evaluate(() => {
    if (document.querySelector('#editorBox .monaco-editor')) return '#editorBox .monaco-editor';
    if (document.querySelector('#editorBox .cm-content')) return '#editorBox .cm-content';
    return '#source';
  });
  await page.click(editorSelector);;
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await page.keyboard.type('#include <stdio.h>');
  await page.keyboard.press('Enter');
  await page.keyboard.type('int main(void){ /* 我写的C */ return 0; }');
  await sleep(400);

  const afterType = await page.evaluate(() => document.getElementById('source').value.includes('我写的C'));
  out.typedInC = afterType;

  await page.select('#langSelect', 'python');
  await sleep(1200);
  const backToPython = await snap();
  await page.select('#langSelect', 'c');
  await sleep(1200);
  const backToC = await snap();

  // 断言要看完整内容：标记写在第二行，只比首行会误判成「丢了」
  const backToCFull = await page.evaluate(() => document.getElementById('source').value);

  out.roundTrip = {
    pythonEditorHead: backToPython.editorHead,
    pythonIsPython: backToPython.editorIsPython,
    cEditorKept: backToCFull.includes('我写的C'),
    cEditorHead: backToC.editorHead,
    cEditorLines: backToCFull.split('\n').length,
  };

  // ③ C++ 也确认一次
  await page.select('#langSelect', 'cpp');
  await sleep(1500);
  out.afterSwitchToCpp = await snap();

  out.errors = errs;
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close().catch(() => {});
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

out.verdict = {
  pythonInitial: out.pythonInitial?.fileName === 'main.py'
    && out.pythonInitial?.editorIsPython === true
    && out.pythonInitial?.solutionVisible === true
    && out.pythonInitial?.solutionIsPython === true,
  cSwitched: out.afterSwitchToC?.fileName === 'main.c'
    && out.afterSwitchToC?.editorIsC === true
    && out.afterSwitchToC?.solutionIsC === true,
  cTyped: out.typedInC === true,
  roundTripKeepsDraft: out.roundTrip?.pythonIsPython === true
    && out.roundTrip?.cEditorKept === true
    && Number(out.roundTrip?.cEditorLines) >= 2,
  cppSwitched: out.afterSwitchToCpp?.fileName === 'main.cpp'
    && out.afterSwitchToCpp?.editorIsC === true,
  noPageErrors: (out.errors || []).length === 0,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
