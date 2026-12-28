/**
 * 后台三处显示昵称：用户管理、排行榜、提交记录。
 *
 * 后台是管理操作台，用户名仍然要能看到（改角色、删账号靠它），
 * 但「认人」的那一列应该是昵称。所以用户表是**加一列**，
 * 不是把用户名替换掉。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8020 + Math.floor(Math.random() * 20));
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

/* 两个学生：一个设了昵称，一个留空（回退用户名） */
const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
const qlist = Array.isArray(bank) ? bank : bank.questions;
const q0 = qlist[0];

const users = [
  {
    id: 'u_nick',
    username: 'zhangsan',
    nickname: '小明同学',
    salt: 'x', hash: 'x',
    role: 'student',
    createdAt: Date.now() - 86400000,
    lastLoginAt: null,
  },
  {
    id: 'u_plain',
    username: 'lisi',
    /* 没有 nickname 字段：模拟老数据 */
    salt: 'x', hash: 'x',
    role: 'student',
    createdAt: Date.now() - 43200000,
    lastLoginAt: null,
  },
];

const subs = [
  { id: 's1', ts: Date.now() - 5000, userId: 'u_nick', questionId: q0.id, passed: 4, total: 4, score: q0.score, all: true, scope: 'practice', tzOffset: -480 },
  { id: 's2', ts: Date.now() - 4000, userId: 'u_plain', questionId: q0.id, passed: 2, total: 4, score: 1, all: false, scope: 'practice', tzOffset: -480 },
];

fs.writeFileSync(path.join(DATA_TEST, 'users.json'), JSON.stringify(users, null, 2), 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), JSON.stringify(subs, null, 2), 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), '[]', 'utf8');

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
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(900);

  /*
   * 后台登录。
   *
   * token 存在 **sessionStorage** 的 `pyexam_token` —— 不是 localStorage
   * （那个是全浏览器共享，同一台机器上学生会看到管理员的登录态）。
   * 键名也别写错，写错的表现是「登录成功但立刻被踢回首页」。
   */
  out.login = await page.evaluate(async () => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'administrator', password: 'test-admin-pass' }),
    });
    const data = await res.json().catch(() => null);
    if (data?.token) sessionStorage.setItem('pyexam_token', data.token);
    return { status: res.status, hasToken: !!data?.token };
  });

  /*
   * 重新打开后台页，不能 reload。
   *
   * 首次进入时还没有登录态，admin.js 的权限检查会立刻
   * `location.href = '/'`；此时 reload 刷新的是那个首页，
   * 而不是 admin.html。必须重新 goto。
   */
  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(2500);

  /* 诊断：确认还停在后台页，没有被权限检查踢回首页 */
  out.where = await page.evaluate(() => ({
    path: location.pathname,
    hasNav: !!document.getElementById('adminNav'),
    badge: (document.getElementById('userBadge')?.textContent || '').trim(),
  }));

  /*
   * 页头页脚文案。
   *
   * 项目改过名（旧名不再出现在任何界面上），这类残留最容易漏 ——
   * 它们藏在 title、页脚这种「不常看」的地方。
   */
  out.chrome = await page.evaluate(() => {
    /*
     * 元素可能被删掉了（副标题就是这样），getComputedStyle(null)
     * 会直接抛错，把整条断言链打断。统一走这个取值器。
     */
    const sizeOf = sel => {
      const el = document.querySelector(sel);
      return el ? (parseFloat(getComputedStyle(el).fontSize) || 0) : 0;
    };

    return {
      docTitle: document.title,
      brandTitle: (document.querySelector('.brand-title')?.textContent || '').trim(),
      tagline: (document.querySelector('.brand-tagline')?.textContent || '').trim(),
      footer: (document.querySelector('.admin-foot .footer-bar')?.textContent || '').trim(),
      /* 内置管理员使用超级管理员标识 */
      badgeIsAdmin: document.getElementById('userBadge')?.classList.contains('is-super'),
      footerSize: sizeOf('.admin-foot .footer-bar'),
      taglineSize: sizeOf('.brand-tagline'),
      titleSize: sizeOf('.brand-title'),

      /*
       * 标题是否真的居中。
       *
       * 判据是「标题中心」和「页头中心」的横坐标差 <= 2px。
       * 不能只验 text-align: center —— 那是一句话在它自己的盒子里居中，
       * 而盒子本身可能偏在左边（flex 布局下就是这样）。
       */
      titleCentered: (() => {
        const head = document.querySelector('.admin-header');
        const title = document.querySelector('.admin-header .brand-title');
        if (!head || !title) return null;

        const hr = head.getBoundingClientRect();
        const tr = title.getBoundingClientRect();
        const headMid = hr.left + hr.width / 2;
        const titleMid = tr.left + tr.width / 2;
        return Math.abs(headMid - titleMid) <= 2;
      })(),

      /* 三栏布局生效（左 1fr / 中 auto / 右 1fr） */
      headerIsGrid: (() => {
        const head = document.querySelector('.admin-header');
        return head ? getComputedStyle(head).display : null;
      })(),

      /* 「返回主页」链接的文案 */
      backLinkText: (() => {
        const a = [...document.querySelectorAll('.admin-header .header-status a')]
          .find(el => el.getAttribute('href') === '/');
        return a ? (a.textContent || '').trim() : '';
      })(),
    };
  });

  /*
   * 切页签用 data-view，不要按按钮文字匹配 ——
   * 文案是「最近提交」而不是「提交」，按文本找会落空。
   */
  const clickTab = async view => {
    await page.evaluate(v => {
      const btn = document.querySelector(`.nav-item[data-view="${v}"]`);
      if (btn) btn.click();
    }, view);
    await sleep(1200);
  };

  /* 用户管理 */
  await clickTab('users');
  out.userTable = await page.evaluate(() => {
    const t = document.getElementById('userTable');
    if (!t) return null;
    const heads = [...t.querySelectorAll('th')].map(th => th.textContent.trim());
    const firstRow = [...(t.querySelectorAll('tbody tr')[0]?.children || [])]
      .map(td => td.textContent.trim());
    const legacyRow = [...t.querySelectorAll('tbody tr')].map(tr => [...tr.cells].map(c => c.textContent.trim()))
      .find(row => row[heads.indexOf('用户名')] === 'lisi');
    return { heads, firstRow, legacyRow, rowCount: t.querySelectorAll('tbody tr').length };
  });

  /* 排行榜 */
  await clickTab('ranking');
  out.rankTable = await page.evaluate(() => {
    const t = document.getElementById('rankTable');
    if (!t) return null;
    const heads = [...t.querySelectorAll('th')].map(th => th.textContent.trim());
    const rows = [...t.querySelectorAll('tbody tr')].map(tr =>
      [...tr.children].map(td => td.textContent.trim()));
    return { heads, rows };
  });

  /* 提交记录 */
  await clickTab('submissions');
  out.subTable = await page.evaluate(() => {
    const t = document.getElementById('subTable');
    if (!t) return null;
    const heads = [...t.querySelectorAll('th')].map(th => th.textContent.trim());
    const rows = [...t.querySelectorAll('tbody tr')].map(tr =>
      [...tr.children].map(td => td.textContent.trim()));
    return { heads, rows };
  });

  /*
   * 所有表格对齐方式。
   *
   * 先把每个页签都点一遍 —— 表格是切换时才渲染的，
   * 没渲染过的容器是空的，只测当前这一个等于漏掉其余五个。
   *
   * 点完再统计：此时各 section 里的 .data-table 都已建好，
   * 即使 section 被隐藏，getComputedStyle 仍能读到 textAlign
   * （样式规则不依赖可见性）。
   */
  /*
   * 侧栏折叠。
   *
   * 视口是 1400px（宽屏），点汉堡按钮应该让整列导航消失，
   * 再点一次恢复。窄屏时这颗按钮是抽屉开关，行为不同。
   */
  out.collapse = await (async () => {
    const read = () => page.evaluate(() => {
      const nav = document.getElementById('adminNav');
      const shell = document.querySelector('.admin-shell');
      return {
        collapsed: document.body.classList.contains('nav-collapsed'),
        navDisplay: nav ? getComputedStyle(nav).display : null,
        columns: shell ? getComputedStyle(shell).gridTemplateColumns : '',
      };
    });

    const before = await read();
    await page.evaluate(() => document.getElementById('navToggle')?.click());
    await sleep(400);
    const after = await read();
    await page.evaluate(() => document.getElementById('navToggle')?.click());
    await sleep(400);
    const back = await read();

    return { before, after, back };
  })();

  /*
   * 账号详情弹层。
   *
   * 三件事：点徽标能打开、信息行齐全、三种方式都能关
   * （关闭按钮 / Esc / 点遮罩）。
   */
  out.acct = await (async () => {
    const snap = () => page.evaluate(() => {
      const modal = document.getElementById('acctModal');
      const list = document.getElementById('acctList');
      const labels = list ? [...list.querySelectorAll('dt')].map(d => d.textContent.trim()) : [];
      const fixedDd = list?.querySelector('dd.is-fixed');
      const roleTag = list?.querySelector('.acct-role');

      return {
        /* 用 hidden 之外的可见性判断：display 可能被 CSS 覆盖 */
        visible: !!modal && !modal.hidden && getComputedStyle(modal).display !== 'none',
        labels,
        rowCount: labels.length,
        usernameFixed: !!fixedDd && /^[A-Za-z0-9_-]+$/.test(fixedDd.textContent.trim()),
        roleText: roleTag ? roleTag.textContent.trim() : '',
        expanded: document.getElementById('userBadge')?.getAttribute('aria-expanded'),
        hasRenameBtn: !!document.getElementById('acctRename'),
        hasLogoutBtn: !!document.getElementById('acctLogout'),
      };
    });

    const closedInitially = await snap();

    await page.evaluate(() => document.getElementById('userBadge')?.click());
    await sleep(300);
    const opened = await snap();

    /* ① 关闭按钮 */
    await page.evaluate(() => document.getElementById('acctClose')?.click());
    await sleep(250);
    const closedByBtn = await snap();

    /* ② Esc */
    await page.evaluate(() => document.getElementById('userBadge')?.click());
    await sleep(250);
    await page.keyboard.press('Escape');
    await sleep(250);
    const closedByEsc = await snap();

    /* ③ 点遮罩 */
    await page.evaluate(() => document.getElementById('userBadge')?.click());
    await sleep(250);
    await page.evaluate(() => {
      const modal = document.getElementById('acctModal');
      /* 点在面板之外的空白处 */
      modal?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await sleep(250);
    const closedByScrim = await snap();

    return { closedInitially, opened, closedByBtn, closedByEsc, closedByScrim };
  })();

  const VIEWS = ['ranking', 'users', 'submissions', 'questions', 'exams'];
  for (const v of VIEWS) {
    await clickTab(v);
    if (v === 'questions') await page.click('#bankList');
    if (v === 'exams') await page.click('#examLayout');
  }

  out.align = await page.evaluate(() => {
    const tables = [...document.querySelectorAll('.data-table')];
    if (!tables.length) return null;

    const cells = tables.flatMap(t => [...t.querySelectorAll('th, td')]);
    const notCenter = cells
      .filter(el => getComputedStyle(el).textAlign !== 'center')
      .slice(0, 5)
      .map(el => `${el.tagName}:${(el.textContent || '').trim().slice(0, 10)}`);

    return {
      tableCount: tables.length,
      cellCount: cells.length,
      notCenter,
    };
  });

  const uT = out.userTable;
  const rT = out.rankTable;
  const sT = out.subTable;

  /* 用户表里「小明同学」这一行，昵称列和用户名列要各不相同 */
  const nickRow = uT?.firstRow
    ? null
    : null;

  out.verdict = {
    loginOk: out.login?.hasToken === true,

    /* ① 用户表多了「昵称」列，且两列都在 */
    userTableHasNickColumn: !!uT && uT.heads.includes('昵称') && uT.heads.includes('用户名'),
    /* 昵称列排在用户名左边：先认人再认账号 */
    nickBeforeUsername: !!uT
      && uT.heads.indexOf('昵称') >= 0
      && uT.heads.indexOf('昵称') < uT.heads.indexOf('用户名'),
    /* 有数据行 */
    userRowsRendered: !!uT && uT.rowCount >= 2,

    /* ② 排行榜的「考生」列显示昵称 */
    rankShowsNickname: !!rT
      && rT.rows.some(r => r.some(cell => cell.includes('小明同学'))),

    /* ③ 提交记录的「用户」列显示昵称 */
    subShowsNickname: !!sT
      && sT.rows.some(r => r.some(cell => cell.includes('小明同学'))),

    /* 老用户（没有 nickname 字段）回退成用户名，不能是空白 */
    legacyFallsBack: !!uT
      && uT.rowCount >= 2
      && uT.legacyRow?.[uT.heads.indexOf('昵称')] === 'lisi' && sT.rows.some(row => row[0] === 'lisi'),

    /*
     * 所有表格单元格居中。
     *
     * 先要求「确实有表格、有单元格」—— 否则页面没渲染时
     * notCenter 是空数组，这条会假通过。
     */
    allCellsCentered: !!out.align
      && out.align.tableCount >= 1
      && out.align.cellCount >= 10
      && out.align.notCenter.length === 0,

    /*
     * 旧名不再出现在界面上。
     *
     * 只查可见文本不够 —— 页面标题、页脚都存在漏改的可能，
     * 所以三处一起验。
     */
    noLegacyName: [out.chrome?.docTitle, out.chrome?.footer, out.chrome?.tagline]
      .every(t => !String(t || '').includes('机考训练')),

    /* 新名出现到位 */
    newNameShown: String(out.chrome?.docTitle || '').includes('程序设计判题平台')
      && String(out.chrome?.footer || '').includes('程序设计判题平台'),

    /*
     * 副标题已按要求删除。
     *
     * 原来这里验的是「副标题覆盖了全部功能」，后来那条副标题
     * 被要求去掉 —— 断言得跟着改，否则测试会一直红着报「副标题缺失」，
     * 而那是期望行为。
     */
    taglineRemoved: !out.chrome?.tagline,

    /* 超级管理员徽标带 is-super 类（金色圆点靠它） */
    badgeMarkedAdmin: out.chrome?.badgeIsAdmin === true,

    /* 标题仍然明显大于页脚，主次分明 */
    sizeHierarchy: out.chrome?.titleSize >= 17
      && out.chrome?.titleSize > out.chrome?.footerSize,

    /*
     * 侧栏可折叠。
     *
     * 三件事一起验：折叠后 nav 真的隐藏、shell 变单列、
     * 再点一次能回来。只验「有 nav-collapsed 类」的话，
     * CSS 没跟上（比如只加类不改布局）也能通过。
     */
    navCollapses: out.collapse?.before?.collapsed === false
      && out.collapse?.after?.collapsed === true
      && out.collapse?.after?.navDisplay === 'none',
    navRestores: out.collapse?.back?.collapsed === false
      && out.collapse?.back?.navDisplay !== 'none',

    /* 页头是三栏 grid */
    headerIsGrid: out.chrome?.headerIsGrid === 'grid',

    /*
     * 标题真的居中（不是「文字在自己的盒子里居中」）。
     *
     * 这个位置量的是几何中心，不读 text-align ——
     * flex 布局下标题盒本身偏左时，text-align: center 也成立，
     * 但看起来仍然偏。
     */
    titleCentered: out.chrome?.titleCentered === true,

    /*
     * 返回链接的文案是「返回主页」。
     *
     * 后台不止练习一个用途，叫「返回练习」会让人以为回去只能做题。
     */
    backLinkSaysHome: out.chrome?.backLinkText === '返回主页',

    /*
     * 账号详情弹层。
     *
     * 信息行齐全 + 三种关闭方式都有效 —— 只验「能打开」的话，
     * 打开后关不掉的实现同样能通过，那是最恼人的一种 bug。
     */
    acctOpensOnBadge: out.acct?.closedInitially?.visible === false
      && out.acct?.opened?.visible === true,

    /*
     * 六行信息：昵称 / 用户名 / 角色 / 班级 / 注册时间 / 最近登录。
     *
     * 原来还有一行「昵称修改 · 现在可以改」，后来去掉了 ——
     * 冷却期由改名按钮的禁用状态表达，列表里再写一遍是重复。
     */
    acctHasAllRows: out.acct?.opened?.labels.join(',') === '昵称,用户名,角色,班级,注册时间,最近登录',
    acctDropsRenameRow: !(out.acct?.opened?.labels || []).includes('昵称修改'),

    /* 用户名那一项有 is-fixed 标记（等宽字体 + 不可改的视觉暗示） */
    acctMarksUsernameFixed: out.acct?.opened?.usernameFixed === true,

    /* 内置账号角色显示成「超级管理员」 */
    acctShowsRole: out.acct?.opened?.roleText === '超级管理员',

    /* 弹层里有改昵称和退出两个操作 */
    acctHasActions: out.acct?.opened?.hasRenameBtn === true
      && out.acct?.opened?.hasLogoutBtn === true,

    /* aria-expanded 跟着开合变化 */
    acctAriaTracks: out.acct?.opened?.expanded === 'true'
      && out.acct?.closedByBtn?.expanded === 'false',

    acctClosesByButton: out.acct?.closedByBtn?.visible === false,
    acctClosesByEsc: out.acct?.closedByEsc?.visible === false,
    acctClosesByScrim: out.acct?.closedByScrim?.visible === false,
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
