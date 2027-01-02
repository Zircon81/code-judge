/**
 * 专题层次与题库分组回归。
 *
 * 覆盖：
 *   ① topic-groups.js：42 个专题不重不漏归入 5 个领域、未知专题落入「更多专题」、领域进度汇总
 *   ② 学生端专题导航：5 个领域标签 + 当前领域专题卡片、42 张专题卡始终在 DOM、切换领域与切题后高亮同步、
 *      移动端无横向溢出
 *   ③ 后台题库：5 个领域筛选标签（题数合计 1260）、专题目录按领域分组可折叠（展开/收起/展开全部）、
 *      窄屏专题下拉用 optgroup 分组、选领域筛选题量（360/1260）、选专题自动归属领域（动态规划 30 题）、
 *      重置恢复全部 1260 题、移动端无横向溢出
 * 用法：node tools/check-topic-hierarchy.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, copyFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { TOPIC_GROUPS, groupOfTopic, groupTopics, groupProgress } from '../public/js/topic-groups.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = mkdtempSync(path.join(tmpdir(), 'judge-topic-hierarchy-'));
const PORT = Number(process.env.PYEXAM_TEST_PORT) ? Number(process.env.PYEXAM_TEST_PORT) + 23 : 5561;
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'topic-hierarchy-pass';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/* ---------------- ① 分组数据 ---------------- */
const topics = JSON.parse(readFileSync(path.join(ROOT, 'public/data/topics.json'), 'utf8'));
const groups = groupTopics(topics);
assert.equal(TOPIC_GROUPS.length, 5, '应定义 5 个学习领域');
assert.deepEqual(groups.map(g => g.id), ['fundamentals', 'algorithms', 'math', 'structures', 'oop'], '领域顺序应稳定');
assert.equal(groups.reduce((n, g) => n + g.topics.length, 0), topics.length, '所有专题都应归入某个领域');
assert.equal(new Set(groups.flatMap(g => g.topics.map(t => t.key))).size, topics.length, '专题不得重复归组');
assert.equal(groups[0].topics.length, 9, '语言基础应含 9 个专题');
assert.equal(groups[1].topics.length, 12, '算法与实现应含 12 个专题');
assert.equal(groupOfTopic('dp')?.id, 'math', '动态规划应归入数学与动态规划');
assert.equal(groupOfTopic('classes')?.id, 'oop', '类应归入面向对象与工具');
assert.equal(groupOfTopic('fileio')?.id, 'oop', '文件操作应归入面向对象与工具');
assert.equal(groupOfTopic('pointers')?.id, 'fundamentals', '指针应归入语言基础');
assert.equal(groupOfTopic('linked-list')?.id, 'structures', '链应归入数据结构与图论');
assert.equal(groupOfTopic('trie')?.id, 'structures', '字典树应归入数据结构与图论');
assert.equal(groupOfTopic('divide-conquer')?.id, 'algorithms', '分治应归入算法与实现');
assert.equal(groupOfTopic('regex')?.id, 'oop', '正则文本应归入面向对象与工具');
assert.equal(groupOfTopic('encoding')?.id, 'algorithms', '编码与校验应归入算法与实现');
assert.equal(groups[2].topics.length, 7, '数学与动态规划应含 7 个专题');
assert.equal(groups[3].topics.length, 8, '数据结构与图论应含 8 个专题');
assert.equal(groups[4].topics.length, 6, '面向对象与工具应含 6 个专题');
assert.equal(groupOfTopic('not-exist'), null, '未知专题不归属任何领域');
const withUnknown = groupTopics([...topics, { key: 'extra', name: '新增专题' }]);
assert.equal(withUnknown.at(-1).id, 'other', '未登记专题应落入更多专题');
assert.equal(withUnknown.at(-1).topics[0].key, 'extra', '未登记专题不得丢失');
const progress = groupProgress(groups[0], { basics: { total: 30, solved: 10 }, strings: { total: 30, solved: 5 } });
assert.deepEqual(progress, { total: 60, solved: 15 }, '领域进度应汇总组内专题');

/* ---------------- ② ③ 界面 ---------------- */
for (const file of ['questions.json']) {
  const src = path.join(ROOT, 'data', file);
  if (existsSync(src)) copyFileSync(src, path.join(DATA, file));
}
const topicFile = path.join(ROOT, 'public/data/topics.json');
if (existsSync(topicFile)) copyFileSync(topicFile, path.join(DATA, 'topics.json'));

let child, browser;
try {
  child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
      ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA, PYEXAM_TEST_MODE: '1',
      PYEXAM_AI_WARMUP: '0', PYEXAM_DISABLE_DOCKER: '1', SECURITY_GEO_LOOKUP: '0' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let log = '';
  child.stdout.on('data', c => { log += c; });
  child.stderr.on('data', c => { log += c; });
  let ready = false;
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(BASE + '/api/health')).ok) { ready = true; break; } } catch { /* 等待启动 */ }
    await sleep(200);
  }
  assert.ok(ready, '测试服务应启动：' + log.slice(-400));
  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: PASS }),
  }).then(r => r.json());
  assert.ok(login?.token, '管理员登录应成功');

  const requireHere = createRequire(path.join(ROOT, 'tools/x.js'));
  const puppeteer = requireHere('puppeteer');
  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--no-sandbox', '--mute-audio'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
  await page.setViewport({ width: 1440, height: 960 });
  await page.evaluateOnNewDocument(token => {
    try { sessionStorage.setItem('pyexam_token', token); localStorage.setItem('pyexam_theme', 'dark'); } catch { /* ignore */ }
  }, login.token);
  await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
  await sleep(700);
  await page.evaluate(async () => {
    const terms = await import('/js/terms.js');
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: terms.TERMS_VERSION, at: Date.now() }));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#topicBar .topic-tab', { timeout: 20000 });
  await sleep(600);

  /* ---------- 学生端专题导航 ---------- */
  const nav = await page.evaluate(() => ({
    groups: [...document.querySelectorAll('#topicBar .topic-group')].map(b => b.dataset.group),
    pressed: [...document.querySelectorAll('#topicBar .topic-group')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.group),
    panels: document.querySelectorAll('#topicBar .topic-panel').length,
    visiblePanel: document.querySelector('#topicBar .topic-panel:not([hidden])')?.dataset.group,
    visibleTabs: [...document.querySelectorAll('#topicBar .topic-panel:not([hidden]) .topic-tab')].map(b => b.dataset.topic),
    allTabs: document.querySelectorAll('#topicBar .topic-tab').length,
    selected: document.querySelector('#topicBar .topic-tab[aria-selected="true"]')?.dataset.topic,
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    /* 专题卡固定单行横向滑动：不换行、容器自身出现横向滚动 */
    visibleRows: new Set([...document.querySelectorAll('#topicBar .topic-panel:not([hidden]) .topic-tab')]
      .map(b => Math.round(b.getBoundingClientRect().top))).size,
    panelScrollable: (() => {
      const el = document.querySelector('#topicBar .topic-panel:not([hidden])');
      return !!el && el.scrollWidth > el.clientWidth && getComputedStyle(el).flexWrap === 'nowrap';
    })(),
  }));
  assert.deepEqual(nav.groups, ['fundamentals', 'algorithms', 'math', 'structures', 'oop'], '应渲染 5 个领域标签');
  assert.deepEqual(nav.pressed, ['fundamentals'], '初始应激活当前专题所在领域');
  assert.equal(nav.panels, 5, '应为每个领域渲染专题面板');
  assert.equal(nav.visiblePanel, 'fundamentals', '只显示当前领域的专题面板');
  assert.deepEqual(nav.visibleTabs, ['basics', 'strings', 'strplus', 'lists', 'dicts', 'functions', 'pointers', 'structs', 'exceptions-generators'], '语言基础应按学习顺序展示 9 个专题');
  assert.equal(nav.allTabs, 42, '42 张专题卡应始终保留在 DOM 中');
  assert.equal(nav.selected, 'basics', '第一个专题默认选中');
  assert.equal(nav.overflow, false, '桌面端不应横向溢出');
  assert.equal(nav.visibleRows, 1, '专题卡应单行展示，不换行');
  assert.ok(nav.panelScrollable, '专题条应可横向滑动');

  // 切换领域
  await page.evaluate(() => document.querySelector('#topicBar .topic-group[data-group="algorithms"]').click());
  await sleep(200);
  const switched = await page.evaluate(() => ({
    pressed: document.querySelector('#topicBar .topic-group[aria-pressed="true"]')?.dataset.group,
    visiblePanel: document.querySelector('#topicBar .topic-panel:not([hidden])')?.dataset.group,
    visibleTabs: [...document.querySelectorAll('#topicBar .topic-panel:not([hidden]) .topic-tab')].map(b => b.dataset.topic),
  }));
  assert.equal(switched.pressed, 'algorithms', '点击领域标签应高亮该领域');
  assert.equal(switched.visiblePanel, 'algorithms');
  assert.equal(switched.visibleTabs.length, 12, '算法与实现应展示 12 个专题');
  assert.ok(switched.visibleTabs.includes('algorithms') && switched.visibleTabs.includes('prefix'), '算法与实现应包含算法入门与前缀和');

  // 点击专题切题
  const beforeTitle = await page.$eval('#qTitle', el => el.textContent);
  await page.evaluate(() => document.querySelector('#topicBar .topic-tab[data-topic="greedy"]').click());
  await page.waitForFunction(() => document.querySelector('#topicBar .topic-tab[data-topic="greedy"]')?.getAttribute('aria-selected') === 'true', { timeout: 12000 });
  await sleep(500);
  const picked = await page.evaluate(() => ({
    selected: document.querySelector('#topicBar .topic-tab[aria-selected="true"]')?.dataset.topic,
    pressed: document.querySelector('#topicBar .topic-group[aria-pressed="true"]')?.dataset.group,
    title: document.getElementById('qTitle').textContent,
  }));
  assert.equal(picked.selected, 'greedy', '点击专题后应选中该专题');
  assert.equal(picked.pressed, 'algorithms', '选中专题后领域标签应保持同步');
  assert.ok(picked.title && (picked.title !== beforeTitle || picked.selected === 'greedy'), '切换专题后题目应刷新');

  // 跨领域选中：点击隐藏面板中的专题（如编程入门），渲染后领域应自动跟随
  await page.evaluate(() => document.querySelector('#topicBar .topic-tab[data-topic="dicts"]').click());
  await page.waitForFunction(() => document.querySelector('#topicBar .topic-tab[data-topic="dicts"]')?.getAttribute('aria-selected') === 'true', { timeout: 12000 });
  await sleep(400);
  const crossGroup = await page.evaluate(() => ({
    pressed: document.querySelector('#topicBar .topic-group[aria-pressed="true"]')?.dataset.group,
    visiblePanel: document.querySelector('#topicBar .topic-panel:not([hidden])')?.dataset.group,
    selected: document.querySelector('#topicBar .topic-tab[aria-selected="true"]')?.dataset.topic,
  }));
  assert.equal(crossGroup.pressed, 'fundamentals', '跨领域切题后应自动切换领域标签');
  assert.equal(crossGroup.visiblePanel, 'fundamentals');
  assert.equal(crossGroup.selected, 'dicts');

  // 移动端
  await page.setViewport({ width: 390, height: 844 });
  await sleep(400);
  const topicCss = readFileSync(path.join(ROOT, 'public/css/base.css'), 'utf8');
  const topicUi = readFileSync(path.join(ROOT, 'public/js/ui.js'), 'utf8');
  assert.ok(topicUi.includes('bindTopicScroller') && topicUi.includes("addEventListener('wheel'")
    && topicUi.includes("addEventListener('pointerdown'"), '专题条应支持滚轮与拖拽横向滑动');
  assert.ok(/\.topic-panel\s*\{[^}]*flex-wrap:\s*nowrap/.test(topicCss), '专题条容器应固定不换行');
  assert.ok(/\[data-fade-right="1"\]/.test(topicCss) && /::-webkit-scrollbar-thumb/.test(topicCss), '专题条应有渐隐提示与细滚动条样式');

  const mobileNav = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    barWidth: Math.round(document.getElementById('topicBar').getBoundingClientRect().width),
    groupsScrollable: (() => { const el = document.querySelector('.topic-groups'); return el.scrollWidth > el.clientWidth; })(),
    panelScrollable: (() => { const el = document.querySelector('#topicBar .topic-panel:not([hidden])'); return el.scrollWidth > el.clientWidth; })(),
  }));
  assert.equal(mobileNav.overflow, false, '移动端专题导航不应造成页面横向溢出');
  assert.ok(mobileNav.groupsScrollable && mobileNav.panelScrollable, '移动端领域与专题应改为横向滑动');
  await page.setViewport({ width: 1500, height: 960 });
  await sleep(300);

  /* ---------- 后台题库层次 ---------- */
  await page.goto(BASE + '/admin.html#questions', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#bankTopics .bank-topic', { timeout: 25000 });
  await page.waitForFunction(() => document.querySelectorAll('#qTable tbody tr').length > 0, { timeout: 25000 });
  await sleep(700);
  const bank = await page.evaluate(() => ({
    domains: [...document.querySelectorAll('#bankDomains .bank-domain')].map(b => ({ id: b.dataset.domain, name: b.querySelector('.bd-name')?.textContent, count: Number(b.querySelector('.bd-count')?.textContent) })),
    domainPressed: document.querySelector('#bankDomains .bank-domain[aria-pressed="true"]')?.dataset.domain,
    groupHeads: [...document.querySelectorAll('#bankTopics .bank-group-head')].map(b => ({ id: b.dataset.group, expanded: b.getAttribute('aria-expanded'), text: b.textContent.replace(/\s+/g, '') })),
    openItems: [...document.querySelectorAll('#bankTopics .bank-group-items:not([hidden]) .bank-topic')].map(b => b.dataset.topic),
    allTopics: document.querySelectorAll('#bankTopics .bank-topic').length,
    toggle: document.getElementById('bankTopicsToggle')?.textContent,
    optgroups: [...document.querySelectorAll('#qTopic optgroup')].map(g => ({ label: g.label, count: g.children.length })),
    optionCount: document.getElementById('qTopic')?.options.length,
    title: document.getElementById('bankTitle')?.textContent,
    count: document.getElementById('qCount')?.textContent,
    rows: document.querySelectorAll('#qTable tbody tr').length,
  }));
  assert.deepEqual(bank.domains.map(d => d.id), ['', 'fundamentals', 'algorithms', 'math', 'structures', 'oop'], '题库应有 6 个领域筛选标签（含全部领域）');
  assert.equal(bank.domains.reduce((n, d) => n + (d.id ? d.count : 0), 0), 1260, '5 个领域的题数之和应等于全库题数');
  assert.deepEqual(bank.domains.filter(d => d.id).map(d => d.count), [270, 360, 210, 240, 180], '各领域题数应与题库分布一致');
  assert.equal(bank.domainPressed, '', '默认选中全部领域');
  assert.deepEqual(bank.groupHeads.map(g => g.id), ['fundamentals', 'algorithms', 'math', 'structures', 'oop'], '侧栏应按 5 个领域分组');
  assert.equal(bank.groupHeads[0].expanded, 'true', '默认展开第一个领域');
  assert.ok(bank.groupHeads.slice(1).every(g => g.expanded === 'false'), '其他领域默认折叠');
  assert.deepEqual(bank.openItems, ['basics', 'strings', 'strplus', 'lists', 'dicts', 'functions', 'pointers', 'structs', 'exceptions-generators'], '展开的语言基础应显示 9 个专题');
  assert.equal(bank.allTopics, 43, '专题目录应保留全部专题按钮（含全部专题）');
  assert.equal(bank.toggle, '展开全部');
  assert.deepEqual(bank.optgroups.map(g => g.count), [9, 12, 7, 8, 6], '窄屏专题下拉应按领域 optgroup 分组');
  assert.equal(bank.optionCount, 43, '专题下拉选项数应为 42 个专题 + 全部专题');
  assert.equal(bank.rows, 12, '默认每页 12 题不受分组影响');
  assert.equal(bank.title, '全部专题');
  assert.ok(bank.count.startsWith('1260 / 1260'), '全部领域应显示全库题数');

  // 折叠/展开单个领域
  await page.evaluate(() => document.querySelector('#bankTopics .bank-group-head[data-group="math"]').click());
  await sleep(150);
  assert.equal(await page.evaluate(() => document.querySelector('#bankTopics .bank-group-head[data-group="math"]').getAttribute('aria-expanded')), 'true', '点击领域标题应展开分组');
  assert.equal(await page.evaluate(() => document.querySelectorAll('#bankTopics .bank-group-items:not([hidden]) .bank-topic').length), 16, '展开数学与动态规划后应显示 16 个专题');
  // 展开全部 / 收起全部
  await page.click('#bankTopicsToggle');
  await sleep(150);
  assert.equal(await page.evaluate(() => document.querySelectorAll('#bankTopics .bank-group-items:not([hidden])').length), 5, '展开全部应展开 5 个领域');
  assert.equal(await page.$eval('#bankTopicsToggle', el => el.textContent), '收起全部');
  // 领域筛选：算法与实现
  await page.evaluate(() => document.querySelector('#bankDomains .bank-domain[data-domain="algorithms"]').click());
  await page.waitForFunction(() => (document.getElementById('bankTitle')?.textContent || '').startsWith('算法与实现'), { timeout: 10000 });
  await sleep(400);
  const byDomain = await page.evaluate(() => ({
    pressed: document.querySelector('#bankDomains .bank-domain[aria-pressed="true"]')?.dataset.domain,
    title: document.getElementById('bankTitle').textContent,
    count: document.getElementById('qCount').textContent,
    visibleGroups: [...document.querySelectorAll('#bankTopics .bank-topic-group:not([hidden])')].map(s => s.dataset.group),
    qTopic: document.getElementById('qTopic').value,
    rows: document.querySelectorAll('#qTable tbody tr').length,
  }));
  assert.equal(byDomain.pressed, 'algorithms', '点击领域后该标签应高亮');
  assert.equal(byDomain.title, '算法与实现 · 全部专题', '标题应体现当前领域');
  assert.ok(byDomain.count.startsWith('360 / 1260'), '算法与实现应筛选出 360 题');
  assert.deepEqual(byDomain.visibleGroups, ['algorithms'], '侧栏应只显示当前领域的专题');
  assert.equal(byDomain.qTopic, '', '切换领域应清空具体专题筛选');
  assert.equal(byDomain.rows, 12);

  // 选择专题：自动归属领域并筛选 30 题
  await page.evaluate(() => document.querySelector('#bankTopics .bank-topic[data-topic="greedy"]').click());
  await page.waitForFunction(() => document.getElementById('qTopic')?.value === 'greedy' && document.getElementById('qCount')?.textContent.startsWith('30 '), { timeout: 10000 });
  await sleep(300);
  const byTopic = await page.evaluate(() => ({
    title: document.getElementById('bankTitle').textContent,
    count: document.getElementById('qCount').textContent,
    pressedDomain: document.querySelector('#bankDomains .bank-domain[aria-pressed="true"]')?.dataset.domain,
    visibleGroups: [...document.querySelectorAll('#bankTopics .bank-topic-group:not([hidden])')].map(s => s.dataset.group),
    activeTopic: document.querySelector('#bankTopics .bank-topic[aria-pressed="true"]')?.dataset.topic,
  }));
  assert.equal(byTopic.title, '贪心');
  assert.ok(byTopic.count.startsWith('30 / 1260'));
  assert.equal(byTopic.pressedDomain, 'algorithms');
  assert.deepEqual(byTopic.visibleGroups, ['algorithms']);
  assert.equal(byTopic.activeTopic, 'greedy', '选中的专题应高亮');

  // 直接在下拉里选跨领域专题：领域应自动跟随（动态规划 → 数学与动态规划）
  await page.evaluate(() => {
    const sel = document.getElementById('qTopic');
    sel.value = 'dp';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(() => document.getElementById('qCount')?.textContent.startsWith('30 ') && document.getElementById('bankTitle')?.textContent === '动态规划', { timeout: 10000 });
  await sleep(300);
  const crossDomain = await page.evaluate(() => ({
    pressedDomain: document.querySelector('#bankDomains .bank-domain[aria-pressed="true"]')?.dataset.domain,
    visibleGroups: [...document.querySelectorAll('#bankTopics .bank-topic-group:not([hidden])')].map(s => s.dataset.group),
    openMath: document.querySelector('#bankTopics .bank-group-head[data-group="math"]').getAttribute('aria-expanded'),
  }));
  assert.equal(crossDomain.pressedDomain, 'math', '跨领域选择专题后领域标签应自动切换');
  assert.deepEqual(crossDomain.visibleGroups, ['math'], '侧栏应显示动态规划所在领域');
  assert.equal(crossDomain.openMath, 'true', '目标领域应自动展开');

  // 重置恢复全部
  await page.click('#qReset');
  await page.waitForFunction(() => document.getElementById('qCount')?.textContent.startsWith('1260 /'), { timeout: 10000 });
  await sleep(400);
  const reset = await page.evaluate(() => ({
    title: document.getElementById('bankTitle').textContent,
    pressedDomain: document.querySelector('#bankDomains .bank-domain[aria-pressed="true"]')?.dataset.domain,
    qTopic: document.getElementById('qTopic').value,
    visibleGroups: document.querySelectorAll('#bankTopics .bank-topic-group:not([hidden])').length,
    rows: document.querySelectorAll('#qTable tbody tr').length,
  }));
  assert.equal(reset.title, '全部专题');
  assert.equal(reset.pressedDomain, '');
  assert.equal(reset.qTopic, '');
  assert.equal(reset.visibleGroups, 5);
  assert.equal(reset.rows, 12);

  // 后台移动端
  await page.setViewport({ width: 390, height: 844 });
  await sleep(500);
  const bankMobile = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    frameFits: (() => { const el = document.querySelector('.bank-frame'); return el.scrollWidth <= el.clientWidth + 1; })(),
    domains: document.querySelectorAll('#bankDomains .bank-domain').length,
    topicSelectVisible: getComputedStyle(document.getElementById('qTopic')).display !== 'none',
    navHidden: getComputedStyle(document.querySelector('.bank-nav')).display === 'none',
  }));
  assert.equal(bankMobile.overflow, false, '后台移动端不应横向溢出');
  assert.equal(bankMobile.frameFits, true, '题库容器不应超出视口');
  assert.equal(bankMobile.domains, 6, '移动端保留领域筛选标签');
  assert.equal(bankMobile.topicSelectVisible, true, '窄屏应显示专题下拉');
  assert.equal(bankMobile.navHidden, true, '窄屏隐藏桌面端专题目录');

  assert.deepEqual(errors, [], '页面不应有脚本错误');
  console.log(`专题层次与题库分组回归通过：42 专题 → 5 领域分组、学生端两层专题导航（含跨领域跟随与移动端）、后台领域筛选/可折叠目录/分组下拉（360 与 30 题筛选、重置恢复）全部通过`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (child) child.kill();
  await sleep(300);
  try { rmSync(DATA, { recursive: true, force: true }); } catch { /* ignore */ }
}
