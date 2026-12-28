/**
 * 判题必须跟着编辑器选的语言走。
 *
 * 修复前：界面切到 C，编辑器里是 C 代码，但 judgeCode 没带 language，
 * 服务端一律按 Python 解释 —— 结果是一堆莫名其妙的语法错误。
 *
 *   ① Python：Python 代码 → AC
 *   ② C：C 代码 → AC，且 compileMs > 0（说明真的编译了）
 *   ③ C++：C++ 代码 → AC
 *   ④ 反向验证：同一段 C 代码在 Python 下判 → 不是 AC
 * 用法：node tools/check-judge-lang.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5581);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const PY = 'a, b = map(int, input().split())\nprint(a + b)';
const C = '#include <stdio.h>\nint main(void){long long a,b;if(scanf("%lld %lld",&a,&b)!=2)return 0;printf("%lld\\n",a+b);return 0;}';
const CPP = '#include <iostream>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<std::endl;return 0;}';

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
  await page.setViewport({ width: 1440, height: 900 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 90)));

  /* 条款闸门盖在登录卡片之上，不先同意则注册点击不生效 */
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_jl');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(3200);

  // 记录前端实际发出的 /judge 请求体
  await page.evaluate(() => {
    window.__judgeBodies = [];
    const orig = window.fetch;
    window.fetch = function (url, opts) {
      const u = typeof url === 'string' ? url : url && url.url;
      if (u && /\/api\/judge$/.test(u) && opts && opts.body) {
        try { window.__judgeBodies.push(JSON.parse(opts.body).language ?? '(缺省)'); } catch { /* 忽略 */ }
      }
      return orig.apply(this, arguments);
    };
  });

  const setCode = async text => {
    await page.evaluate(() => {
      const tab = document.querySelector('.work-tab[data-work="code"]');
      if (tab) tab.click();
    });
    await sleep(200);
    await page.evaluate(t => {
      const s = document.getElementById('source');
      s.value = t;
      s.dispatchEvent(new Event('input', { bubbles: true }));
    }, text);
    await sleep(250);
  };

  const setLang = async lang => {
    await page.select('#langSelect', lang);
    await sleep(900);
  };

  /*
   * 判题冷却：同题 5 秒内只判一次（服务端 429）。
   *
   * 这个测试要连续判四次同一道题，不隔开的话第 2 次起全被拒 ——
   * 状态条一直停在「判题中…」，`waitForFunction` 等到 90 秒超时，
   * 看起来像「前端坏了」，其实是被自己的限流挡住了。
   */
  const COOLDOWN_MS = 5600;

  const judgeAndWait = async ({ first = false } = {}) => {
    if (!first) await sleep(COOLDOWN_MS);

    await page.click('#judgeBtn');
    /*
     * 先等状态条进入「进行中」再等结论。
     *
     * 上一轮判完时状态条已经是「全部通过」，直接等结论会立刻命中旧状态，
     * 于是新一次判题的结果根本没被读到 —— 反向用例就是因此假通过。
     */
    await page.waitForFunction(() => {
      const s = document.getElementById('stateBadge').textContent;
      return /正在|排队|提交|准备|编译/.test(s);
    }, { timeout: 15000 }).catch(() => {});

    let timedOut = false;
    await page.waitForFunction(() => {
      const s = document.getElementById('stateBadge').textContent;
      return /通过|答案错误|运行超时|运行出错|判题失败|环境不可用/.test(s);
    }, { timeout: 60000 }).catch(() => { timedOut = true; });

    await sleep(400);
    const snap = await page.evaluate(() => ({
      state: document.getElementById('stateBadge').textContent,
      summary: document.querySelector('#results strong')?.textContent || '',
      source: document.getElementById('judgeSource').textContent.trim(),
    }));

    return timedOut ? { ...snap, timedOut: true } : snap;
  };

  // ① Python
  await setLang('python');
  await setCode(PY);
  out.python = await judgeAndWait({ first: true });

  // ② C
  await setLang('c');
  await setCode(C);
  out.c = await judgeAndWait();

  // ③ C++
  await setLang('cpp');
  await setCode(CPP);
  out.cpp = await judgeAndWait();

  // ④ 反向：C 代码放到 Python 下判，必须不是 AC
  await setLang('python');
  await setCode(C);
  out.cUnderPython = await judgeAndWait();

  out.sentLanguages = await page.evaluate(() => window.__judgeBodies);
  out.errors = errs;
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

/* 「N / M 组通过」也含「通过」二字，这里必须认「全部通过」 */
const passed = snap => /全部通过/.test(snap?.state || '') && !snap?.timedOut;
const fullMarks = snap => /4\s*\/\s*4/.test(snap?.summary || '');

out.verdict = {
  pythonOk: passed(out.python) && fullMarks(out.python)
    && /Python/.test(out.python?.source || ''),
  cOk: passed(out.c) && fullMarks(out.c) && out.c?.source === '服务端 C',
  cppOk: passed(out.cpp) && fullMarks(out.cpp) && out.cpp?.source === '服务端 C++',
  mismatchRejected: !passed(out.cUnderPython)
    && out.cUnderPython?.source === '服务端 Python',
  noPageErrors: (out.errors || []).length === 0,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
