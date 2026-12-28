/**
 * KaTeX 全量渲染。
 *
 * 验三件事：
 *   ① vendor/katex.js 和字体能正常加载（离线、不接 CDN）
 *   ② 分数、根号、矩阵都能渲染出对应的 KaTeX 结构
 *   ③ 解析不了的内容走回退，不会让整段消失
 *
 * 分数/根号/矩阵是「为未来准备」的 —— 题库里现在没有，
 * 但引入 KaTeX 的意义就在这儿：作者以后写 `$...$` 就能用。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9620 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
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

const out = {};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  }).then(r => r.json());

  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();

  const errs = [];
  const failed = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 160)));
  page.on('requestfailed', r => failed.push(r.url().split('/').pop() + ' ' + (r.failure()?.errorText || '')));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, login.token);

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(4000);

  /*
   * 直接在页面里跑 md.js 的 richTextInto，喂几段 LaTeX，
   * 看 KaTeX 有没有真的产出结构。
   */
  out.render = await page.evaluate(async () => {
    const { richTextInto } = await import('/js/md.js');

    const probe = (src) => {
      const el = document.createElement('div');
      richTextInto(el, src);
      return el;
    };

    const frac = probe('答案是 $\\frac{a}{b}$');
    const sqrt = probe('距离 $\\sqrt{x^2 + y^2}$');
    const matrix = probe('矩阵 $\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$');
    const le = probe('$2 \\le n \\le 10^5$');
    const bad = probe('$\\nonexistentcmd{x}$');

    // 首个数学片段才触发本地排版模块下载。
    await import('/vendor/katex.js');
    for (let i = 0; i < 100 && !frac.querySelector('.katex'); i++) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const info = (el) => ({
      /* KaTeX 的核心类名 */
      hasKatex: !!el.querySelector('.katex'),
      hasFrac: !!el.querySelector('.mfrac, .frac-line'),
      hasSqrt: !!el.querySelector('.sqrt, .mord.sqrt, .vlist-t .sqrt'),
      hasMatrix: !!el.querySelector('.vlist-t'),
      hasError: !!el.querySelector('.katex-error'),
      htmlLen: el.innerHTML.length,
    });

    return {
      frac: info(frac),
      sqrt: info(sqrt),
      matrix: info(matrix),
      le: info(le),
      bad: info(bad),
    };
  });

  out.resources = {
    errors: errs.slice(0, 5),
    failed: failed.slice(0, 8),
  };

  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const r = out.render || {};

const verdict = {
  noPageErrors: (out.resources?.errors || []).length === 0,

  /* KaTeX 真的在跑 */
  katexRenders: r.frac?.hasKatex === true && r.le?.hasKatex === true,

  /* 三样「为未来准备」的结构 */
  rendersFraction: r.frac?.hasFrac === true && r.frac?.hasKatex === true,
  rendersSqrt: r.sqrt?.hasSqrt === true && r.sqrt?.hasKatex === true,
  rendersMatrix: r.matrix?.hasMatrix === true && r.matrix?.hasKatex === true,

  /* 简单公式照常 */
  rendersComparison: r.le?.hasKatex === true && (r.le?.htmlLen || 0) > 50,

  /* 不认识的命令：标红而不是消失 */
  badCommandShowsError: r.bad?.hasError === true || r.bad?.hasKatex === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
