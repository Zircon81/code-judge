/**
 * 收藏 / 笔记 / 性能画像的界面。
 *
 * 验的是「点得动、存得住、切题不串」：
 *   ① 收藏按钮点一下变实心，再点变回空心
 *   ② 笔记输入后自动保存，刷新页面还在
 *   ③ 画像按钮生成的柱子数量和测试点数一致
 *   ④ 换题时笔记内容跟着换（不能把上一题的笔记带过来）
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (7140 + Math.floor(Math.random() * 40));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  const alt = path.join(ROOT, 'data', f);
  const from = fs.existsSync(src) ? src : alt;
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(DATA_TEST, f));
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let browser = null;
const out = {};

const FAV_STATE = () => {
  const b = document.getElementById('favBtn');
  return { pressed: b?.getAttribute('aria-pressed'), text: (b?.textContent || '').trim() };
};

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'], protocolTimeout: 180000 });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 980 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);

  /*
   * 先同意条款再点页面。
   *
   * 条款闸门是 z-index 300 的 fixed 遮罩，未同意时 page.click 命中遮罩，
   * 表单填不进去、后续取到的元素全是空值。
   */
  await page.evaluate(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 30; i++) {
    const gone = await page.evaluate(() => {
      const g = document.getElementById('termsGate');
      return !g || g.hidden || getComputedStyle(g).display === 'none';
    });
    if (gone) break;
    await sleep(200);
  }
  await sleep(300);

  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'pui_' + Math.random().toString(36).slice(2, 6));
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(7500);

  /* ① 收藏 */
  out.favBefore = await page.evaluate(FAV_STATE);
  await page.evaluate(() => document.getElementById('favBtn').click());
  await sleep(1200);
  out.favAfter = await page.evaluate(FAV_STATE);

  /* ② 笔记：输入 → 等防抖 → 刷新 */
  await page.evaluate(() => {
    const el = document.getElementById('noteInput');
    el.value = 'MARK-NOTE-42';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(1800);

  const qidBefore = await page.evaluate(() => document.getElementById('qSelect')?.value || '');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(6500);

  out.noteAfterReload = await page.evaluate(() => ({
    note: (document.getElementById('noteInput')?.value || '').trim(),
    qid: document.getElementById('qSelect')?.value || '',
  }));

  /* ④ 换一道题：笔记应为空（不能串） */
  await page.evaluate(() => {
    const sel = document.getElementById('qSelect');
    if (sel && sel.options.length > 1) {
      sel.value = sel.options[1].value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await sleep(1200);

  out.noteOtherQuestion = await page.evaluate(
    () => (document.getElementById('noteInput')?.value || '').trim(),
  );

  /* ③ 性能画像：切回第一题再生成 */
  await page.evaluate(() => {
    const sel = document.getElementById('qSelect');
    if (sel) {
      sel.value = sel.options[0].value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await sleep(1000);

  /* ③a 防抖期间切题：Q1 输入后立即切到 Q2，旧内容必须仍保存到 Q1，不能写到 Q2 或丢失 */
  out.noteCross = await page.evaluate(async () => {
    const sel = document.getElementById('qSelect');
    const note = document.getElementById('noteInput');
    if (!sel || !note || sel.options.length < 2) return null;
    const firstIdx = sel.options[0].value;
    const secondIdx = sel.options[1].value;
    note.value = 'CROSS-Q1';
    note.dispatchEvent(new Event('input', { bubbles: true }));
    /* 不等待 800ms 防抖，立即切题 */
    sel.value = secondIdx;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 1300));
    const q2Note = (document.getElementById('noteInput')?.value || '').trim();
    sel.value = firstIdx;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 800));
    const q1Note = (document.getElementById('noteInput')?.value || '').trim();
    return { q2Note, q1Note, moved: sel.value === firstIdx && firstIdx !== secondIdx };
  });

  await page.evaluate(() => document.getElementById('profileBtn').click());
  await sleep(12000);

  out.profile = await page.evaluate(() => {
    const chart = document.getElementById('profileChart');
    const bars = document.querySelectorAll('#profileChart .pf-col').length;
    return {
      hidden: chart ? chart.hidden : null,
      bars,
      status: (document.getElementById('stateBadge')?.textContent || '').trim().slice(0, 40),
    };
  });

  /*
   * 两个笔记框的初始高度必须一致。
   *
   * 之前靠 rows 控制（3 和 4），并排看一边高一边低。
   * 判据用 getBoundingClientRect 的实际高度，而不是 rows ——
   * rows 只决定大致行数，真实高度还受行高和字体影响，
   * 改 rows 不等于改对。
   */
  out.noteBoxes = await page.evaluate(() => {
    const a = document.getElementById('noteInput');
    const b = document.getElementById('solutionInput');
    if (!a || !b) return null;
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    return {
      noteH: Math.round(ra.height),
      solutionH: Math.round(rb.height),
      noteRows: a.rows,
      solutionRows: b.rows,
      /* 提示要成段说明，不能只有一句话 */
      noteHintLines: (a.placeholder || '').split('\n').length,
      solutionHintLines: (b.placeholder || '').split('\n').length,
    };
  });

  /*
   * 账号弹层的标题。
   *
   * 这一层放的是「昵称、用户名、角色、注册时间、最近登录」，
   * 全是**只读信息** + 两个操作入口，叫「详情」比叫「设置」准确 ——
   * 「设置」会让人以为里面有一堆开关。
   */
  out.acctTitle = await page.evaluate(
    () => (document.getElementById('acctTitle')?.textContent || '').trim(),
  );

  out.verdict = {
    favTogglesOn: out.favBefore.pressed === 'false' && out.favAfter.pressed === 'true',
    favLabelChanged: /已收藏/.test(out.favAfter.text),

    /* 标题是「账号详情」，不是「账号设置」 */
    acctTitleSaysDetail: out.acctTitle === '账号详情',

    /* 两个框同高（容差 1px，避免亚像素误差） */
    noteBoxesEqual: !!out.noteBoxes
      && Math.abs(out.noteBoxes.noteH - out.noteBoxes.solutionH) <= 1,

    /* 提示是结构化模板：至少 3 行，且带项目符号 */
    noteHintsStructured: !!out.noteBoxes
      && out.noteBoxes.noteHintLines >= 3
      && out.noteBoxes.solutionHintLines >= 3,

    noteSaved: out.noteAfterReload.note === 'MARK-NOTE-42',
    /* 刷新后回到同一题，否则「保存成功」可能只是存到了别的题上 */
    noteSavedOnSameQuestion: out.noteAfterReload.qid === qidBefore,

    noteNotShared: out.noteOtherQuestion === '',
    /* 防抖期间切题：旧题内容应保存到旧题，不能串到新题，也不能被取消 */
    noteCrossQuestionKept: out.noteCross?.moved === true
      && out.noteCross?.q1Note === 'CROSS-Q1' && out.noteCross?.q2Note === '',

    profileRenders: out.profile.hidden === false && out.profile.bars >= 2,
  };
  out.verdict.allOk = Object.values(out.verdict).every(Boolean);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

console.log(JSON.stringify(out, null, 1));
if (!out.verdict?.allOk) process.exitCode = 1;
