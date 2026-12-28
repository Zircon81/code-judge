/**
 * 收藏列表 / 排行榜的界面。
 *
 * 验四件事：
 *   ① 登录后两个入口按钮出现
 *   ② 收藏浮层能打开，空态有说明而不是白板
 *   ③ 排行榜浮层能打开，表头和行都渲染出来
 *   ④ 自己那一行有高亮标记
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (7680 + Math.floor(Math.random() * 40));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}

/*
 * 造假数据：三个用户各做了不同的题。
 *
 * 不造的话，榜上全是新注册的空用户，每行 0/0/0/0 ——
 * 「总分等于三项之和」在 0+0+0=0 时永远成立，
 * 这条断言就等于没写。
 */
{
  const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
  const list = Array.isArray(bank) ? bank : bank.questions;
  const hard = list.find(q => q.level === '困难');
  const easy = list.find(q => q.level === '简单');

  const users = [
    { id: 'u1', username: 'zhangsan', role: 'student' },
    { id: 'u2', username: 'lisi', role: 'student' },
    { id: 'u3', username: 'wangwu', role: 'student' },
  ];

  const now = Date.now();
  const subs = [
    { id: 's1', ts: now - 9000, userId: 'u1', questionId: hard.id, passed: 4, total: 4, score: hard.score, all: true, scope: 'practice', tzOffset: -480 },
    { id: 's2', ts: now - 8000, userId: 'u1', questionId: easy.id, passed: 4, total: 4, score: easy.score, all: true, scope: 'practice', tzOffset: -480 },
    { id: 's3', ts: now - 7000, userId: 'u2', questionId: easy.id, passed: 3, total: 4, score: Math.round(easy.score * 0.75), all: false, scope: 'practice', tzOffset: -480 },
    { id: 's4', ts: now - 6000, userId: 'u3', questionId: hard.id, passed: 2, total: 4, score: Math.round(hard.score * 0.5), all: false, scope: 'practice', tzOffset: -480 },
  ];

  fs.writeFileSync(path.join(DATA_TEST, 'users.json'), JSON.stringify(users, null, 2), 'utf8');
  fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), JSON.stringify(subs, null, 2), 'utf8');
  fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), '[]', 'utf8');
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

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(1000);

  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'rk_' + Math.random().toString(36).slice(2, 6));
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(7500);

  /* ① 两个入口是否出现 */
  out.buttons = await page.evaluate(() => ({
    fav: document.getElementById('favListBtn')?.hidden === false,
    rank: document.getElementById('rankBtn')?.hidden === false,
  }));

  /* ② 收藏浮层（新用户没有收藏，应显示空态提示） */
  await page.evaluate(() => document.getElementById('favListBtn')?.click());
  await sleep(900);
  out.fav = await page.evaluate(() => ({
    open: document.getElementById('favList')?.hidden === false,
    hint: (document.getElementById('flHint')?.textContent || '').trim(),
    empty: !!document.querySelector('#flItems .fl-empty'),
    emptyText: (document.querySelector('#flItems .fl-empty')?.textContent || '').slice(0, 30),
  }));

  await page.evaluate(() => document.getElementById('flClose')?.click());
  await sleep(300);

  /* ③ 排行榜 */
  await page.evaluate(() => document.getElementById('rankBtn')?.click());
  await sleep(1800);

  out.rank = await page.evaluate(() => {
    const box = document.getElementById('rankBoard');
    const rows = document.querySelectorAll('#rkRows tr');
    const heads = [...document.querySelectorAll('.rk-table th')].map(th => th.textContent.trim());
    const me = document.querySelector('#rkRows tr.is-me');

    /*
     * 每一行：把表格上能看到的三个分加起来，和总分列比。
     *
     * 这是最硬的一条 —— 后端的公式和前端显示的列一旦不同步
     * （比如通过奖励被算两遍），这里立刻能发现。
     */
    const sums = [...rows].map(tr => {
      const tds = tr.querySelectorAll('td');
      const num = i => Number((tds[i]?.textContent || '0').trim()) || 0;
      /* 列顺序：名次 / 用户 / 做题 / 打卡 / 考试 / 总分 */
      return {
        practice: num(2),
        active: num(3),
        exam: num(4),
        total: num(5),
        sum: num(2) + num(3) + num(4),
      };
    });

    return {
      open: box?.hidden === false,
      rowCount: rows.length,
      heads,
      hint: (document.getElementById('rkHint')?.textContent || '').trim().slice(0, 60),
      hasMeRow: !!me,
      /* 第一行应该是名次 1，且总分列是数字 */
      firstRank: (rows[0]?.querySelector('.rk-rank')?.textContent || '').trim(),
      firstTotal: (rows[0]?.querySelector('.rk-c-total')?.textContent || '').trim(),
      sums,
    };
  });

  /* ④ 排序：点表头切换列与方向 */
  out.sort = await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const th = key => document.querySelector(`.rk-table th[data-sort="${key}"]`);
    const state = () => {
      const sorted = document.querySelector('.rk-table th.is-sorted');
      return {
        key: sorted?.dataset.sort || '',
        dir: sorted?.dataset.dir || '',
      };
    };

    /* 打开时默认按总分降序 */
    const initial = state();

    /* 点「做题」：换列，默认降序 */
    th('practice')?.click();
    await sleep(150);
    const afterPractice = state();

    /* 再点一次：同一列切升序 */
    th('practice')?.click();
    await sleep(150);
    const afterToggle = state();

    /* 点「用户」：换列，默认升序 */
    th('name')?.click();
    await sleep(150);
    const afterName = state();

    /*
     * 名次列不该可排序 —— 名次是按总分推出来的，
     * 再给一个「按名次排序」和「按总分排序」完全等价。
     */
    const rankTh = document.querySelector('.rk-table th.rk-c-rank');
    const beforeRankClick = state();
    rankTh?.click();
    await sleep(150);
    const afterRankClick = state();

    return {
      initial,
      afterPractice,
      afterToggle,
      afterName,
      rankSortable: !!document.querySelector('.rk-table th[data-sort="rank"]'),
      rankClickIgnored: beforeRankClick.key === afterRankClick.key
        && beforeRankClick.dir === afterRankClick.dir,
    };
  });

  /*
   * ④.5 每列的悬停说明必须各不相同。
   *
   * 之前整段规则挂在 `<table title>` 上，四个没有自己 title 的单元格
   * 悬停看到的都是同一段话 —— 像是四列共用一个说明。
   */
  out.hints = await page.evaluate(() => {
    const th = key => document.querySelector(`.rk-table th[data-sort="${key}"]`);
    const rankTh = document.querySelector('.rk-table th.rk-c-rank');
    const table = document.querySelector('.rk-table');
    const td = key => {
      const idx = { practice: 2, active: 3, exam: 4, total: 5 }[key];
      return document.querySelectorAll('#rkRows tr')[0]?.querySelectorAll('td')[idx];
    };

    return {
      tableTitle: table?.getAttribute('title') || '',
      rank: rankTh?.title || '',
      name: th('name')?.title || '',
      practice: th('practice')?.title || '',
      active: th('active')?.title || '',
      exam: th('exam')?.title || '',
      total: th('total')?.title || '',
      /* 单元格也有自己的拆解说明 */
      tdPractice: td('practice')?.title || '',
      tdActive: td('active')?.title || '',
      tdExam: td('exam')?.title || '',
      tdTotal: td('total')?.title || '',
    };
  });

  /*
   * ⑤ 禁止选中 + 全部居中。
   *
   * 必须量 **单元格** 而不是表格 —— base.css 里有一条
   *   td, th { user-select: text }
   * 显式把单元格设成可选，父元素设 none 挡不住它。
   * 我之前只量 .rk-table，读到 none 就以为成了，实际照样能拖蓝。
   */
  out.cells = await page.evaluate(() => {
    const td = document.querySelector('#rkRows td');
    const th = document.querySelector('.rk-table th');
    const numTd = document.querySelector('#rkRows td.rk-c-num');
    const cs = el => (el ? getComputedStyle(el) : null);

    return {
      tdSelect: cs(td)?.userSelect,
      thSelect: cs(th)?.userSelect,
      tdAlign: cs(td)?.textAlign,
      thAlign: cs(th)?.textAlign,
      numAlign: cs(numTd)?.textAlign,
    };
  });

  /* ⑥ 关闭后应该收起 */
  await page.evaluate(() => document.getElementById('rkClose')?.click());
  await sleep(300);
  out.closed = await page.evaluate(
    () => document.getElementById('rankBoard')?.hidden === true,
  );

  out.verdict = {
    buttonsShown: out.buttons.fav === true && out.buttons.rank === true,

    favOpens: out.fav.open === true,
    /* 空态要说明「怎么才能有收藏」，不能只留白板 */
    favEmptyExplained: out.fav.empty === true && /收藏/.test(out.fav.emptyText || ''),

    rankOpens: out.rank.open === true && out.rank.rowCount >= 1,
    /*
     * 表头五列。
     *
     * 「通过」已合并进「做题」—— 单独一栏时它纯按数量算，
     * 通过 10 道简单题 +50、通过 3 道困难题 +15，反而奖励刷简单题。
     */
    rankHeads: ['名次', '用户', '做题', '打卡', '考试', '总分']
      .every(h => out.rank.heads.includes(h)),
    noSolvedColumn: !out.rank.heads.includes('通过'),
    rankHasNumbers: /^\d+$/.test(out.rank.firstRank || '')
      && /^\d+$/.test(out.rank.firstTotal || ''),

    /* 自己那一行要高亮，否则几十行里找不到 */
    rankHighlightsMe: out.rank.hasMeRow === true,

    /*
     * 排序。
     *
     * 三次点击验三件事：默认按总分降序、换列用该列默认方向、
     * 同列再点切方向。只验「点了有反应」的话，
     * 方向永远是 desc 也能通过。
     */
    sortDefaultsToTotal: out.sort?.initial?.key === 'total'
      && out.sort?.initial?.dir === 'desc',
    sortSwitchesColumn: out.sort?.afterPractice?.key === 'practice'
      && out.sort?.afterPractice?.dir === 'desc',
    sortTogglesDirection: out.sort?.afterToggle?.key === 'practice'
      && out.sort?.afterToggle?.dir === 'asc',
    /* 用户名这类文本列，正序才有意义 */
    sortNameAscFirst: out.sort?.afterName?.key === 'name'
      && out.sort?.afterName?.dir === 'asc',

    /* 名次列不可排序：点了也没反应，也不该有 data-sort */
    rankColumnNotSortable: out.sort?.rankSortable === false
      && out.sort?.rankClickIgnored === true,

    /*
     * 各列说明互不相同。
     *
     * 判据是「五个字段的文本两两不等」+「表格本身不挂 title」——
     * 只验「都有 title」的话，全都一样也能通过。
     */
    hintsDistinct: (() => {
      const h = out.hints || {};
      const texts = [h.rank, h.name, h.practice, h.active, h.exam, h.total]
        .filter(Boolean);
      return texts.length === 6 && new Set(texts).size === 6;
    })(),

    /* 表格不能再挂 title，否则会盖住每一列 */
    tableHasNoTitle: (out.hints?.tableTitle || '') === '',

    /* 每列讲的是自己的规则 */
    hintContentMatches: /做题|最高分|难度/.test(out.hints?.practice || '')
      && /打卡|活跃|天/.test(out.hints?.active || '')
      && /考试|场/.test(out.hints?.exam || ''),

    /* 单元格有具体拆解，不是只有表头有说明 */
    cellsHaveBreakdown: /\+/.test(out.hints?.tdTotal || '')
      && /活跃|天/.test(out.hints?.tdActive || ''),

    /* 表格不可选中 —— 量的是单元格，不是表格本身 */
    notSelectable: out.cells?.tdSelect === 'none' && out.cells?.thSelect === 'none',

    /* 内容居中：普通单元格、表头、数字列都要居中 */
    contentCentered: out.cells?.tdAlign === 'center'
      && out.cells?.thAlign === 'center'
      && out.cells?.numAlign === 'center',

    /*
     * 每行的总分必须等于表格上其余三项之和。
     *
     * 后端公式和前端列一旦不同步（例如通过奖励被加了两遍），
     * 屏幕上会出现「63 + 2 = 75」这种一眼看不出的错。
     *
     * 要求「至少有一行分数不为 0」—— 否则 0+0+0=0 永远成立，
     * 这条断言看着绿其实什么都没验。
     */
    totalsAddUp: (out.rank.sums || []).some(r => r.total > 0)
      && (out.rank.sums || []).every(r => r.total === r.sum),

    closesOk: out.closed === true,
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
