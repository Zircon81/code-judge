/**
 * CodeMirror 官方扩展可用性对照表。
 *
 * 背景：esm.sh 给每个 npm 子包生成带版本范围的 import URL，
 * ES 模块按 URL 去重，于是可能出现「两份 @codemirror/state」，
 * 导致扩展里的 Facet/StateField 和我们的 EditorState 不认。
 *
 * 报错长这样，且不指明是哪个扩展：
 *   Unrecognized extension value in extension set ([object Object])
 *
 * 这个脚本逐项验证「我要用的那些扩展到底能不能装进 EditorState」，
 * 免得又靠猜。
 * 用法：node tools/check-cm-matrix.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5701);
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

const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
try {
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练 IDE/.test(log)) break; }
  await sleep(900);

  const page = await browser.newPage();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(500);

  const res = await page.evaluate(async () => {
    // Test the production bundle, whose imports share one EditorState version.
    const cm = await import('/vendor/codemirror.js');
    const [st,vw,cmd,lg,ac,py,cpp] = Array(7).fill(cm);

    // 我要用的每一个扩展
    const cases = {
      'lineNumbers': () => vw.lineNumbers(),
      'highlightActiveLine': () => vw.highlightActiveLine(),
      'highlightActiveLineGutter': () => vw.highlightActiveLineGutter(),
      'drawSelection': () => vw.drawSelection(),
      'dropCursor': () => vw.dropCursor(),
      'lineWrapping': () => vw.EditorView.lineWrapping,
      'theme': () => vw.EditorView.theme({ '&': { color: '#fff' } }, { dark: true }),
      'updateListener': () => vw.EditorView.updateListener.of(() => {}),
      'domEventHandlers': () => vw.EditorView.domEventHandlers({ blur: () => false }),
      'keymap.of': () => vw.keymap.of([{ key: 'Mod-s', run: () => true }]),

      'history': () => cmd.history(),
      'undo/redo 函数': () => ({ ok: typeof cmd.undo === 'function' && typeof cmd.redo === 'function' }),
      'defaultKeymap': () => vw.keymap.of(cmd.defaultKeymap),
      'historyKeymap': () => vw.keymap.of(cmd.historyKeymap),

      'autocompletion': () => ac.autocompletion(),
      'closeBrackets': () => ac.closeBrackets(),

      'foldGutter': () => lg.foldGutter(),
      'codeFolding': () => lg.codeFolding(),
      'indentOnInput': () => lg.indentOnInput(),
      'syntaxHighlighting': () => lg.syntaxHighlighting(lg.defaultHighlightStyle),
      'bracketMatching': () => lg.bracketMatching(),
      'HighlightStyle.define': () => lg.syntaxHighlighting(lg.HighlightStyle.define([])),

      'python()': () => py.python(),
      'cpp()': () => cpp.cpp(),
    };

    const results = {};
    for (const [name, make] of Object.entries(cases)) {
      try {
        const ext = make();
        // 「函数可用」这类返回普通对象，单独判断
        if (ext && ext.ok === true) { results[name] = 'ok'; continue; }
        st.EditorState.create({ doc: 'x', extensions: [ext] });
        results[name] = 'ok';
      } catch (e) {
        results[name] = 'FAIL: ' + String(e.message).slice(0, 52);
      }
    }

    // python() 是否真的带语法树（能折叠、能高亮的前提）
    let hasTree = false;
    try {
      const s = st.EditorState.create({ doc: 'def f():\n    return 1\n', extensions: [py.python()] });
      hasTree = !!lg.syntaxTree(s) && lg.syntaxTree(s).length > 5;
    } catch { /* 忽略 */ }

    return { results, hasTree };
  });

  const ok = Object.entries(res.results).filter(([, v]) => v === 'ok');
  const fail = Object.entries(res.results).filter(([, v]) => v !== 'ok');

  console.log('=== 可用 (' + ok.length + ') ===');
  for (const [k] of ok) console.log('  ok   ' + k);
  console.log('\n=== 不可用 (' + fail.length + ') ===');
  for (const [k, v] of fail) console.log('  ' + v.padEnd(58) + k);
  console.log('\n语法树可用:', res.hasTree);
  if(fail.length||!res.hasTree)process.exitCode=1;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}
