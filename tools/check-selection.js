/**
 * 文本选中策略：界面控件不可拖蓝，内容区可复制。
 *
 * 之前是「逐个列举要禁用的元素」，总会有漏网的 ——
 * 编辑器栏的文件名 main.py、折叠标题「解题提示」都能被拖蓝，
 * 在深色主题下是一块很刺眼的亮蓝。
 *
 * 现在改成「默认不可选 + 白名单放开」，这里逐项验证。
 * 用法：node tools/check-selection.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5661);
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
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练 IDE/.test(log)) break; }
  await sleep(900);

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1300, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 90)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_sel');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(3400);

  const check = () => page.evaluate(() => {
    const ua = sel => {
      const el = document.querySelector(sel);
      if (!el) return 'missing';
      return getComputedStyle(el).userSelect || getComputedStyle(el).webkitUserSelect || 'unknown';
    };
    return {
      // 应当不可选：界面控件 + 题面正文
      notSelectable: {
        '编辑器栏文件名': ua('#editorFileName'),
        '解题提示标题': ua('#hintBox > summary'),
        '参考答案标题': ua('#solutionBox > summary'),
        '页头标题': ua('.brand-title'),
        '题号': ua('#qIndex'),
        '难度标签': ua('#qLevel'),
        '工作页签': ua('.work-tab'),
        '按钮': ua('#judgeBtn'),
        '统计行': ua('#qStats'),
        '输入格式标签': ua('.light .label'),

        // 题面正文：学生读题不需要选中，拖一下就是一大片蓝
        '题目标题': ua('#qTitle'),
        '题目描述': ua('#qDesc'),
        '输入格式正文': ua('#qInputFormat'),
        '输出格式正文': ua('#qOutputFormat'),
        '数据范围': ua('#qLimits'),
        '样例输入': ua('#qSampleIn'),
        '样例输出': ua('#qSampleOut'),
      },
      // 应当可选：真正要复制的东西
      selectable: {
        '编辑器': ua('#source'),
        'stdin': ua('#stdin'),
        '输出区': ua('#stdout'),
        '控制台': ua('.log'),
      },
    };
  });

  out.practice = await check();

  // 考试模式下正文也不该可选，但代码仍要能选
  await page.evaluate(() => {
    document.body.classList.add('is-exam');
  });
  await sleep(300);
  out.exam = await page.evaluate(() => {
    const ua = sel => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).userSelect : 'missing';
    };
    return {
      desc: ua('#qDesc'),
      source: ua('#source'),
    };
  });

  out.errors = errs;
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

// 汇总：不可选的应该是 none，可选的应该是 text/auto
const none = ['none'];
const textish = ['text', 'auto'];
const bad = [];
for (const [k, v] of Object.entries(out.practice?.notSelectable || {})) {
  if (!none.includes(v)) bad.push('不可选却可拖蓝: ' + k + ' = ' + v);
}
for (const [k, v] of Object.entries(out.practice?.selectable || {})) {
  if (!textish.includes(v)) bad.push('应可复制却禁用: ' + k + ' = ' + v);
}

console.log(JSON.stringify(out, null, 1));
console.log('\n=== 问题 ===');
console.log(bad.length ? bad.map(b => '  ' + b).join('\n') : '  无');
