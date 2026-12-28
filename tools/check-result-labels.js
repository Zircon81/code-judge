/**
 * 判题结果区的中文与来源显示。
 *
 *   ① 「判题来源」跟着语言变：Python / C / C++
 *   ② 状态条不再出现 Accepted，也不重复「通过」
 *   ③ 每个测试点显示「✓ 通过」而不是「✓ Accepted」
 *   ④ 失败时显示中文状态（答案错误 / 运行错误）
 * 用法：node tools/check-result-labels.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5601);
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
const browser = await puppeteer.launch({ headless: true, protocolTimeout: 60000, args: ['--disable-gpu'] });
try {
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  page.setDefaultTimeout(30000);
  /* 任何原生对话框都直接关掉：无头环境里它会卡住渲染线程 */
  page.on('dialog', d => d.dismiss());
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 90)));

  /* 条款闸门盖在登录闸门之上，不先同意则注册点击落在遮罩上 */
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_lbl');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(3200);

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

  const judge = async () => {
    await page.click('#judgeBtn');
    await page.waitForFunction(() => {
      const s = document.getElementById('stateBadge').textContent;
      return /通过|错误|超时|超限|Exceeded|Error/.test(s);
    }, { timeout: 90000 });
    await sleep(400);
    return page.evaluate(() => ({
      badge: document.getElementById('stateBadge').textContent.trim(),
      source: document.getElementById('judgeSource').textContent.trim(),
      summary: document.querySelector('#results strong')?.textContent.trim() || '',
      caseStatuses: [...document.querySelectorAll('#results .case-right > span:first-child')]
        .map(el => el.textContent.trim()).slice(0, 3),
      hasAccepted: /Accepted/.test(document.getElementById('results').textContent),
    }));
  };

  // Python
  await page.select('#langSelect', 'python');
  await sleep(900);
  await setCode(PY);
  out.python = await judge();

  // C
  await sleep(5200);
  await page.select('#langSelect', 'c');
  await sleep(900);
  await setCode(C);
  out.c = await judge();

  // C++
  await sleep(5200);
  await page.select('#langSelect', 'cpp');
  await sleep(900);
  await setCode(CPP);
  out.cpp = await judge();

  // 错误代码：看中文状态
  await sleep(5200);
  await page.select('#langSelect', 'python');
  await sleep(900);
  await setCode('print(0)');
  out.wrong = await judge();

  out.errors = errs;
} catch (e) {
  out.fatal = e.message;
} finally {
  /* 关闭浏览器可能因 Windows 文件锁失败；它不该盖掉真正的断言结果 */
  await browser.close().catch(() => {});
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

out.verdict = {
  pythonLabeled: /通过/.test(out.python?.badge || '') && out.python?.source === '服务端 Python',
  cLabeled: /通过/.test(out.c?.badge || '') && out.c?.source === '服务端 C',
  cppLabeled: /通过/.test(out.cpp?.badge || '') && out.cpp?.source === '服务端 C++',
  wrongChinese: /未通过|答案错误|错误/.test(out.wrong?.badge || '')
    || (out.wrong?.caseStatuses || []).some(s => /答案错误/.test(s)),
  noAcceptedWord: [out.python, out.c, out.cpp, out.wrong].every(j => j?.hasAccepted === false),
  caseLabelsChinese: (out.python?.caseStatuses || []).length > 0
    && (out.python?.caseStatuses || []).every(s => !/Accepted/.test(s)),
  noPageErrors: (out.errors || []).length === 0,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
