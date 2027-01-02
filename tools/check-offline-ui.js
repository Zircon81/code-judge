/**
 * 离线工作台浏览器回归（静态站点 + 无头浏览器，不依赖后端）。
 * 覆盖：多草稿管理（自动保存 / 模板 / 导入 / 切换 / 清空 / 删除 / 刷新恢复 / 下载 / 旧数据迁移）、
 *       速查手册（分类 / 搜索 / 空状态 / 复制）、离线自测（答题 / 判分 / 错题解析 / 只练错题 / 成绩历史）、
 *       自测 2.0（错题本 / 收藏 / 答题卡 / 计时 / 会话恢复与退出 / 分类统计）、记忆卡复习与键盘操作、
 *       数据与同步页（策略持久化 / 备份导出导入）、页签键盘切换、390px 与 360px 无横向溢出、无页面脚本错误。
 */
import { createServer } from 'node:http';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { QUIZ } from '../public/js/offline-data.js';

const requireHere = createRequire(path.join(process.cwd(), 'tools/x.js'));
const puppeteer = requireHere('puppeteer');
const mime = { '.html':'text/html;charset=utf-8', '.css':'text/css;charset=utf-8', '.js':'text/javascript;charset=utf-8', '.png':'image/png', '.webmanifest':'application/manifest+json' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    const file = path.join(process.cwd(), 'public', url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch { res.writeHead(404); res.end('not found'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const tmp = await mkdtemp(path.join(tmpdir(), 'offline-preview-'));
const importFile = path.join(tmp, 'demo_note.py');
await writeFile(importFile, 'def add(a, b):\n    return a + b\n');
const results = [];
const check = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond || !detail ? '' : ' — ' + detail));
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const downloadDir = await mkdtemp(path.join(tmpdir(), 'offline-downloads-'));
const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--no-sandbox'] });
try {
  const context = browser.defaultBrowserContext();
  await context.overridePermissions(base, ['clipboard-read', 'clipboard-write']).catch(() => {});
  const page = await browser.newPage();
  const cdp = await page.createCDPSession();
  await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir }).catch(() => {});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('Failed to load resource')) errors.push('console:' + message.text()); });
  page.on('dialog', dialog => dialog.accept().catch(() => {}));
  await page.setViewport({ width: 1440, height: 1000 });
  async function unlockOffline(target, { setup = false, pass = 'offline-test-pass-1' } = {}) {
    await target.waitForFunction(() => {
      const gate = document.getElementById('offlineGate');
      return gate && !gate.hidden && document.getElementById('offlineGateTitle');
    }, { timeout: 8000 });
    const title = await target.evaluate(() => document.getElementById('offlineGateTitle')?.textContent || '');
    if (setup) {
      if (!title.includes('设置')) throw new Error('首次进入应显示设置离线口令：' + title);
      await target.type('#offlinePassphrase', pass);
      await target.type('#offlinePassphraseConfirm', pass);
      await target.click('#offlineGateSubmit');
    } else {
      if (!title.includes('解锁')) throw new Error('再次进入应显示解锁离线口令：' + title);
      await target.type('#offlinePassphrase', pass);
      await target.click('#offlineGateSubmit');
    }
    await target.waitForFunction(() => !document.getElementById('offlineMain')?.hidden, { timeout: 8000 });
    await target.evaluate(async () => {
      const vault = await import('/js/offline-vault.js');
      window.__storeJson = key => { const raw = vault.readRaw(key); if (raw === null || raw === undefined || raw === '') return null; try { return JSON.parse(raw); } catch { return null; } };
      window.__storeRaw = key => vault.readRaw(key);
    });
  }
  await page.goto(base + '/offline.html', { waitUntil: 'networkidle0' });
  await sleep(200);
  await unlockOffline(page, { setup: true });
  await sleep(250);

  /* 初始布局 */
  const initial = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    tabs: [...document.querySelectorAll('[data-offline-tab]')].map(b => [b.dataset.offlineTab, b.getAttribute('aria-selected')]),
    drafts: document.querySelectorAll('#offlineDraftList .pwa-draft-item').length,
    templates: [...document.getElementById('offlineTemplate').options].map(o => o.textContent),
    lines: document.getElementById('offlineLineNumbers').textContent,
    meta: document.getElementById('offlineDraftMeta').textContent,
  }));
  check('初始无横向溢出', initial.overflow <= 1, String(initial.overflow));
  check('默认选中草稿页签', initial.tabs.find(t => t[0] === 'drafts')[1] === 'true' && initial.tabs.filter(t => t[1] === 'true').length === 1);
  check('默认草稿列表 1 项与模板选项 4 个', initial.drafts === 1 && initial.templates.length === 5, JSON.stringify(initial));

  /* 草稿编辑、行号、自动保存 */
  await page.click('#offlineCode');
  await page.type('#offlineCode', 'def main():\n    print("hi")');
  const typed = await page.evaluate(() => ({
    lines: document.getElementById('offlineLineNumbers').textContent,
    meta: document.getElementById('offlineDraftMeta').textContent,
    listTitle: document.querySelector('#offlineDraftList .pwa-draft-item strong')?.textContent,
  }));
  check('输入后行号与元信息更新', typed.lines === '1\n2' && typed.meta.includes('2 行') && typed.meta.includes('有未保存'), JSON.stringify(typed));
  check('列表标题按首行显示', typed.listTitle === 'def main():', typed.listTitle);
  await sleep(900);
  const saved = await page.evaluate(() => {
    const raw = window.__storeJson('code-judge:offline-drafts');
    return { version: raw?.version, activeCode: raw?.drafts?.find(d => d.id === raw.activeId)?.code, meta: document.getElementById('offlineDraftMeta').textContent };
  });
  check('输入后防抖自动保存到本机', saved.version === 3 && saved.activeCode.includes('def main():') && saved.activeCode.includes('print("hi")') && saved.meta.includes('已保存'), JSON.stringify(saved));

  /* Tab 缩进与自动缩进 */
  await page.evaluate(() => { const ta = document.getElementById('offlineCode'); ta.focus(); ta.selectionStart = ta.selectionEnd = ta.value.length; });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  const indent = await page.evaluate(() => document.getElementById('offlineCode').value);
  check('回车自动缩进与 Tab 插入 4 空格', indent.includes('    print("hi")\n    '), JSON.stringify(indent));

  /* 标题与语言 */
  await page.type('#offlineTitle', '演示草稿');
  await page.select('#offlineLanguage', 'cpp');
  const renamed = await page.evaluate(() => ({
    title: document.querySelector('#offlineDraftList .pwa-draft-item.is-active strong')?.textContent,
    meta: document.querySelector('#offlineDraftList .pwa-draft-item.is-active span')?.textContent,
  }));
  check('修改标题与语言同步到列表', renamed.title === '演示草稿' && renamed.meta.includes('C++'), JSON.stringify(renamed));

  /* 新建草稿 + 模板 */
  await page.click('#offlineNew');
  const afterNew = await page.evaluate(() => ({ count: document.querySelectorAll('#offlineDraftList .pwa-draft-item').length, meta: document.getElementById('offlineDraftMeta').textContent, value: document.getElementById('offlineCode').value, tabCount: document.getElementById('offlineTabDraftCount').textContent }));
  check('新建草稿后列表为 2 项且编辑区为空', afterNew.count === 2 && afterNew.value === '' && afterNew.tabCount === '2', JSON.stringify(afterNew));
  await page.select('#offlineTemplate', 'c-solve');
  const afterTemplate = await page.evaluate(() => ({ title: document.getElementById('offlineTitle').value, lang: document.getElementById('offlineLanguage').value, code: document.getElementById('offlineCode').value, count: document.querySelectorAll('#offlineDraftList .pwa-draft-item').length }));
  check('模板新建 C 主程序草稿', afterTemplate.title === 'C 主程序' && afterTemplate.lang === 'c' && afterTemplate.code.includes('int main(void)') && afterTemplate.count === 3, JSON.stringify(afterTemplate).slice(0, 200));

  /* 搜索草稿 */
  await page.type('#offlineDraftSearch', '演示');
  const searched = await page.evaluate(() => ({ visible: document.querySelectorAll('#offlineDraftList .pwa-draft-item').length, count: document.getElementById('offlineDraftCount').textContent }));
  check('草稿搜索过滤与计数', searched.visible === 1 && searched.count.includes('1 / 3'), JSON.stringify(searched));
  await page.evaluate(() => { const input = document.getElementById('offlineDraftSearch'); input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); });

  /* 切换草稿 */
  await page.evaluate(() => { const item = [...document.querySelectorAll('#offlineDraftList .pwa-draft-item')].find(node => node.innerText.includes('演示草稿')); item?.querySelector('.pwa-draft-open')?.click(); });
  const switched = await page.evaluate(() => ({ title: document.getElementById('offlineTitle').value, lang: document.getElementById('offlineLanguage').value, code: document.getElementById('offlineCode').value, status: document.getElementById('offlineStatus').textContent }));
  check('切换草稿回填标题/语言/正文', switched.title === '演示草稿' && switched.lang === 'cpp' && switched.code.includes('print("hi")') && switched.status.includes('已切换'), JSON.stringify(switched).slice(0, 220));

  /* 导入文件 */
  const inputHandle = await page.$('#offlineImportFile');
  await inputHandle.uploadFile(importFile);
  await page.waitForFunction(() => document.getElementById('offlineStatus').textContent.includes('已导入'), { timeout: 10000 });
  const imported = await page.evaluate(() => ({ title: document.getElementById('offlineTitle').value, lang: document.getElementById('offlineLanguage').value, code: document.getElementById('offlineCode').value, count: document.querySelectorAll('#offlineDraftList .pwa-draft-item').length }));
  check('导入 .py 文件生成草稿并识别语言', imported.title === 'demo_note' && imported.lang === 'python' && imported.code.includes('return a + b') && imported.count === 4, JSON.stringify(imported).slice(0, 200));

  /* 清空内容（确认弹窗自动接受）与删除草稿 */
  await page.click('#offlineClear');
  await sleep(100);
  const cleared = await page.evaluate(() => ({ code: document.getElementById('offlineCode').value, title: document.getElementById('offlineTitle').value }));
  check('清空内容仅清空正文保留标题', cleared.code === '' && cleared.title === 'demo_note', JSON.stringify(cleared));
  await page.click('#offlineDelete');
  await sleep(120);
  const deleted = await page.evaluate(() => ({ count: document.querySelectorAll('#offlineDraftList .pwa-draft-item').length, status: document.getElementById('offlineStatus').textContent }));
  check('删除草稿后列表减少', deleted.count === 3 && deleted.status.includes('已删除草稿'), JSON.stringify(deleted));

  /* 重载恢复 */
  await page.reload({ waitUntil: 'networkidle0' });
  await unlockOffline(page);
  await sleep(300);
  const reloaded = await page.evaluate(() => ({ count: document.querySelectorAll('#offlineDraftList .pwa-draft-item').length, activeTitle: document.getElementById('offlineTitle').value, meta: document.getElementById('offlineDraftMeta').textContent, status: document.getElementById('offlineStatus').textContent }));
  check('刷新后草稿与当前选择保持', reloaded.count === 3 && reloaded.activeTitle === 'C 主程序' && reloaded.status.includes('已恢复本机草稿'), JSON.stringify(reloaded).slice(0, 200));
  /* 下载当前草稿 */
  await page.click('#offlineDownload');
  let downloaded = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const files = (await import('node:fs/promises')).readdir ? await (await import('node:fs/promises')).readdir(downloadDir).catch(() => []) : [];
    const ready = files.find(name => !name.endsWith('.crdownload'));
    if (ready) { downloaded = ready; break; }
    await sleep(100);
  }
  const downloadText = downloaded ? await readFile(path.join(downloadDir, downloaded), 'utf8').catch(() => '') : '';
  const downloadStatus = await page.evaluate(() => document.getElementById('offlineStatus').textContent);
  check('下载当前草稿生成对应语言文件', downloaded === 'C 主程序.c' && downloadText.includes('int main(void)') && downloadStatus.includes('已发起文件下载'), JSON.stringify({ downloaded, status: downloadStatus }));

  /* 复制草稿 */
  const copyBefore = await page.evaluate(() => document.querySelectorAll('#offlineDraftList .pwa-draft-item').length);
  await page.click('#offlineCopy');
  await sleep(120);
  const copiedDraft = await page.evaluate(() => ({ count: document.querySelectorAll('#offlineDraftList .pwa-draft-item').length, title: document.getElementById('offlineTitle').value, code: document.getElementById('offlineCode').value, status: document.getElementById('offlineStatus').textContent }));
  check('复制当前草稿生成副本', copiedDraft.count === copyBefore + 1 && copiedDraft.title === 'C 主程序 副本' && copiedDraft.code.includes('int main(void)') && copiedDraft.status.includes('已复制当前草稿'), JSON.stringify(copiedDraft).slice(0, 200));

  /* 速查手册 */
  await page.click('#offlineTabReference');
  await page.waitForFunction(() => !document.getElementById('panelReference').hidden);
  const refInit = await page.evaluate(() => ({ cards: document.querySelectorAll('#offlineRefList .pwa-ref-card').length, chips: [...document.querySelectorAll('#offlineRefChips .pwa-chip')].map(c => c.textContent), count: document.getElementById('offlineRefCount').textContent }));
  check('速查初始展示 12 个主题与 6 个分类', refInit.cards === 12 && refInit.chips.length === 6 && refInit.count.includes('12'), JSON.stringify(refInit).slice(0, 220));
  await page.type('#offlineRefSearch', '二分');
  const refSearch = await page.evaluate(() => ({ cards: [...document.querySelectorAll('#offlineRefList .pwa-ref-card')].map(c => c.dataset.section), count: document.getElementById('offlineRefCount').textContent }));
  check('速查关键词过滤命中', refSearch.cards.length >= 2 && refSearch.cards.includes('algo-idea') && refSearch.count.includes('匹配'), JSON.stringify(refSearch));
  await page.evaluate(() => { const input = document.getElementById('offlineRefSearch'); input.value = '不存在的关键词xyz'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  const emptyRef = await page.evaluate(() => ({ empty: !!document.querySelector('#offlineRefList .pwa-empty'), count: document.getElementById('offlineRefCount').textContent }));
  check('速查无结果时展示空状态', emptyRef.empty && emptyRef.count.includes('0'), JSON.stringify(emptyRef));
  await page.evaluate(() => { const input = document.getElementById('offlineRefSearch'); input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.evaluate(() => { const chip = [...document.querySelectorAll('#offlineRefChips .pwa-chip')].find(c => c.dataset.category === 'python'); chip?.click(); });
  const refCat = await page.evaluate(() => ({ cards: [...document.querySelectorAll('#offlineRefList .pwa-ref-card')].map(c => c.dataset.section), pressed: [...document.querySelectorAll('#offlineRefChips .pwa-chip[aria-pressed="true"]')].map(c => c.dataset.category) }));
  check('速查分类筛选生效', refCat.cards.length === 2 && refCat.cards.every(id => id.startsWith('python')) && refCat.pressed.join() === 'python', JSON.stringify(refCat));
  await page.evaluate(() => { const chip = [...document.querySelectorAll('#offlineRefChips .pwa-chip')].find(c => c.dataset.category === 'all'); chip?.click(); });
  await page.click('#offlineRefList .pwa-copy-btn');
  await sleep(250);
  const copied = await page.evaluate(() => ({ btn: document.querySelector('#offlineRefList .pwa-copy-btn')?.textContent, live: document.getElementById('offlineRefStatus').textContent }));
  check('速查示例复制并提示', (copied.btn === '已复制' || copied.btn === '复制失败') && copied.live.length > 0, JSON.stringify(copied));

  /* 离线自测 */
  await page.click('#offlineTabQuiz');
  await page.waitForFunction(() => !document.getElementById('panelQuiz').hidden);
  const quizHome = await page.evaluate(() => ({ text: document.getElementById('offlineQuiz').innerText, categories: document.getElementById('offlineQuizCategory').options.length, counts: [...document.getElementById('offlineQuizCount').options].map(o => o.textContent) }));
  check('自测首页展示题库规模与筛选项', quizHome.text.includes('题库共 56 题') && quizHome.categories === 7 && quizHome.counts.length === 3, JSON.stringify(quizHome).slice(0, 260));

  const answerCurrent = async correct => {
    const info = await page.evaluate(() => ({ question: document.getElementById('offlineQuizQuestion').textContent, options: [...document.querySelectorAll('#offlineQuiz .pwa-quiz-option')].map(b => b.querySelector('span').textContent) }));
    const question = QUIZ.find(item => item.question === info.question);
    if (!question) throw Error('question not found: ' + info.question);
    const correctText = question.options[question.answer];
    const pickIndex = correct ? info.options.indexOf(correctText) : info.options.findIndex(text => text !== correctText);
    await page.evaluate(index => document.querySelector(`#offlineQuiz .pwa-quiz-option[data-option="${index}"]`).click(), pickIndex);
    return { question, correct: correct ? question : null };
  };

  await page.select('#offlineQuizOrder', 'sequence');
  await page.select('#offlineQuizCount', '10');
  await page.click('#offlineQuizStart');
  await page.waitForSelector('#offlineQuiz .pwa-quiz-option');
  const firstPlay = await page.evaluate(() => ({ progress: document.querySelector('.pwa-quiz-progress')?.innerText, bar: document.querySelector('.pwa-progress')?.getAttribute('aria-valuenow'), options: document.querySelectorAll('.pwa-quiz-option').length }));
  check('自测答题页进度与选项渲染', firstPlay.progress.includes('第 1 / 10 题') && firstPlay.bar === '1' && firstPlay.options === 4, JSON.stringify(firstPlay));
  for (let i = 0; i < 10; i++) {
    await answerCurrent(true);
    if (i < 9) {
      await page.evaluate(() => { const btn = [...document.querySelectorAll('.pwa-quiz-nav .pwa-btn')].find(b => b.textContent.trim() === '下一题'); btn?.click(); });
      await page.waitForFunction(n => document.querySelector('.pwa-quiz-progress')?.innerText.includes(`第 ${n} / 10 题`), {}, i + 2);
    }
  }
  await page.click('#offlineQuizSubmit');
  await page.waitForSelector('.pwa-quiz-result');
  const resultFull = await page.evaluate(() => ({ score: document.querySelector('.pwa-quiz-result').dataset.score, text: document.getElementById('offlineQuiz').innerText, ring: document.querySelector('.pwa-score-ring span')?.textContent }));
  check('全部答对得 100 分且无错题区', resultFull.score === '100' && resultFull.text.includes('答对 10 / 10 题') && !resultFull.text.includes('错题回顾'), JSON.stringify(resultFull).slice(0, 220));

  /* 分类 6 题、故意答错 1 题 */
  await page.evaluate(() => { const btn = [...document.querySelectorAll('.pwa-quiz-actions .pwa-btn')].find(b => b.textContent.trim() === '再来一组'); btn?.click(); });
  await page.waitForSelector('#offlineQuizStart');
  await page.select('#offlineQuizCategory', 'cstruct');
  await page.waitForFunction(() => document.getElementById('offlineQuizCount')?.value === '6');
  await page.click('#offlineQuizStart');
  await page.waitForSelector('#offlineQuiz .pwa-quiz-option');
  let wrongQuestion = null;
  for (let i = 0; i < 6; i++) {
    const state = await answerCurrent(i !== 1);
    if (i === 1) wrongQuestion = state.question;
    if (i < 5) {
      await page.evaluate(() => { const btn = [...document.querySelectorAll('.pwa-quiz-nav .pwa-btn')].find(b => b.textContent.trim() === '下一题'); btn?.click(); });
      await page.waitForFunction(n => document.querySelector('.pwa-quiz-progress')?.innerText.includes(`第 ${n} / 6 题`), {}, i + 2);
    }
  }
  await page.click('#offlineQuizSubmit');
  await page.waitForSelector('.pwa-quiz-result');
  const resultWrong = await page.evaluate(() => ({ score: document.querySelector('.pwa-quiz-result').dataset.score, text: document.getElementById('offlineQuiz').innerText, reviews: document.querySelectorAll('.pwa-review-item').length }));
  check('答错 1 题得 83 分并展示错题解析', resultWrong.score === '83' && resultWrong.text.includes('答对 5 / 6 题') && resultWrong.reviews === 1 && resultWrong.text.includes('解析：'), JSON.stringify(resultWrong).slice(0, 260));
  await page.evaluate(() => { const btn = [...document.querySelectorAll('.pwa-quiz-actions .pwa-btn')].find(b => b.textContent.includes('只练错题')); btn?.click(); });
  await page.waitForFunction(() => document.querySelector('.pwa-quiz-progress')?.innerText.includes('第 1 / 1 题'));
  const retryPlay = await page.evaluate(() => ({ text: document.getElementById('offlineQuiz').innerText, question: document.getElementById('offlineQuizQuestion').textContent }));
  check('只练错题仅包含错题', retryPlay.text.includes('错题练习') && retryPlay.question === wrongQuestion.question, JSON.stringify(retryPlay).slice(0, 180));
  await answerCurrent(true);
  await page.click('#offlineQuizSubmit');
  await page.waitForSelector('.pwa-quiz-result');
  const retryResult = await page.evaluate(() => ({ score: document.querySelector('.pwa-quiz-result').dataset.score, text: document.getElementById('offlineQuiz').innerText }));
  check('错题重练答对得 100 分', retryResult.score === '100' && retryResult.text.includes('答对 1 / 1 题'), JSON.stringify(retryResult).slice(0, 180));

  /* 成绩历史 */
  await page.evaluate(() => { const btn = [...document.querySelectorAll('.pwa-quiz-actions .pwa-btn')].find(b => b.textContent.trim() === '返回设置'); btn?.click(); });
  await page.waitForSelector('#offlineQuizStart');
  const homeAgain = await page.evaluate(() => ({ text: document.getElementById('offlineQuiz').innerText, rows: document.querySelectorAll('.pwa-history-list li').length, stored: window.__storeJson('code-judge:offline-quiz')?.history?.length }));
  check('成绩历史落盘并在首页展示', homeAgain.rows === 3 && homeAgain.stored === 3 && homeAgain.text.includes('最近成绩'), JSON.stringify({ rows: homeAgain.rows, stored: homeAgain.stored }));

  /* 自测 2.0：累计统计、错题本、收藏、答题卡、计时、会话恢复与退出 */
  const quizHome2 = await page.evaluate(() => ({
    text: document.getElementById('offlineQuiz').innerText,
    wrong: document.querySelectorAll('.pwa-wrongbook .pwa-wrong-row').length,
    stored: window.__storeJson('code-judge:offline-quiz'),
  }));
  check('自测首页展示累计统计与错题本', quizHome2.text.includes('累计作答 17 题') && quizHome2.text.includes('正确率 94%') && quizHome2.wrong === 1
    && quizHome2.stored?.version === 2 && Object.keys(quizHome2.stored.stats?.wrongBook || {}).length === 1, JSON.stringify({ text: quizHome2.text.slice(0, 180), wrong: quizHome2.wrong }).slice(0, 240));

  await page.select('#offlineQuizOrder', 'sequence');
  await page.evaluate(() => { const select = document.getElementById('offlineQuizCategory'); select.value = 'cstruct'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForFunction(() => document.getElementById('offlineQuizCount')?.value === '6');
  await page.click('#offlineQuizStart');
  await page.waitForSelector('#offlineQuiz .pwa-quiz-option');
  const q3First = await page.evaluate(() => ({ question: document.getElementById('offlineQuizQuestion').textContent, timer: document.getElementById('offlineQuizTimer')?.textContent }));
  const q3Item = QUIZ.find(item => item.question === q3First.question);
  check('答题页展示计时器与题目', /^用时 \d{2}:\d{2}$/.test(q3First.timer || '') && !!q3Item, JSON.stringify(q3First).slice(0, 120));
  await page.click('#offlineQuizStar');
  const starState = await page.evaluate(() => ({ pressed: document.getElementById('offlineQuizStar').getAttribute('aria-pressed'), text: document.getElementById('offlineQuizStar').textContent, favorites: window.__storeJson('code-judge:offline-quiz')?.stats?.favorites }));
  check('收藏当前题目写入收藏列表', starState.pressed === 'true' && starState.text.includes('已收藏') && (starState.favorites || []).includes(q3Item.id), JSON.stringify(starState));
  await page.evaluate(() => document.querySelector('#offlineQuiz .pwa-quiz-option[data-option="0"]').click());
  await page.evaluate(() => document.querySelector('.pwa-quiz-sheet .pwa-sheet-num[data-goto="2"]').click());
  await page.waitForFunction(() => document.querySelector('.pwa-quiz-progress')?.innerText.includes('第 3 / 6 题'));
  const sheetState = await page.evaluate(() => ({ current: document.querySelector('.pwa-sheet-num.is-current')?.textContent, answered: document.querySelectorAll('.pwa-sheet-num.is-answered').length }));
  check('答题卡支持跳题并标记已作答', sheetState.current === '3' && sheetState.answered === 1, JSON.stringify(sheetState));
  await page.reload({ waitUntil: 'networkidle0' });
  await unlockOffline(page);
  await sleep(350);
  const resumeView = await page.evaluate(() => ({ panelQuizHidden: document.getElementById('panelQuiz').hidden, resume: document.getElementById('offlineQuizResume')?.textContent || '', text: document.getElementById('offlineQuiz')?.innerText || '', session: window.__storeJson('code-judge:offline-quiz')?.session }));
  check('刷新后首页出现继续上次练习入口', resumeView.panelQuizHidden === false && resumeView.resume === '继续答题' && resumeView.text.includes('上次练习尚未提交') && resumeView.session?.index === 2, JSON.stringify({ hidden: resumeView.panelQuizHidden, session: resumeView.session }).slice(0, 200));
  await page.click('#offlineQuizResume');
  await page.waitForFunction(() => document.querySelector('.pwa-quiz-progress')?.innerText.includes('第 3 / 6 题'));
  const resumed = await page.evaluate(() => ({ options: document.querySelectorAll('#offlineQuiz .pwa-quiz-option').length, timer: document.getElementById('offlineQuizTimer')?.textContent }));
  check('恢复会话回到中断题目并继续计时', resumed.options === 4 && /^用时 \d{2}:\d{2}$/.test(resumed.timer || ''), JSON.stringify(resumed));
  await page.click('#offlineQuizExit');
  await page.waitForSelector('#offlineQuizStart');
  const exited = await page.evaluate(() => ({ notice: document.querySelector('.pwa-notice')?.textContent || '', stored: window.__storeJson('code-judge:offline-quiz'), resume: !!document.getElementById('offlineQuizResume'), fav: !!document.getElementById('offlineQuizFavorites') }));
  check('退出练习清除未完成会话并保留收藏', exited.notice.includes('已退出未完成的练习') && exited.stored?.session === null && exited.resume === false && exited.fav === true, JSON.stringify({ notice: exited.notice, session: exited.stored?.session, fav: exited.fav }));

  await page.click('#offlineQuizFavorites');
  await page.waitForSelector('#offlineQuiz .pwa-quiz-option');
  const favPlaying = await page.evaluate(() => ({ text: document.querySelector('.pwa-quiz-progress')?.innerText || '', question: document.getElementById('offlineQuizQuestion').textContent }));
  check('收藏练习进入单题模式', favPlaying.text.includes('收藏练习') && favPlaying.question === q3Item.question, JSON.stringify(favPlaying).slice(0, 160));
  await answerCurrent(true);
  await page.click('#offlineQuizSubmit');
  await page.waitForSelector('.pwa-quiz-result');
  const favResult = await page.evaluate(() => ({ score: document.querySelector('.pwa-quiz-result').dataset.score, text: document.getElementById('offlineQuiz').innerText }));
  check('收藏练习判分并记录成绩', favResult.score === '100' && favResult.text.includes('答对 1 / 1 题'), JSON.stringify(favResult).slice(0, 180));
  await page.evaluate(() => { const btn = [...document.querySelectorAll('.pwa-quiz-actions .pwa-btn')].find(b => b.textContent.trim() === '返回设置'); btn?.click(); });
  await page.waitForSelector('#offlineQuizStart');
  const wrongBefore = await page.evaluate(() => ({ rows: document.querySelectorAll('.pwa-wrongbook .pwa-wrong-row').length, quick: !!document.getElementById('offlineQuizWrong') }));
  check('错题本展示待巩固题目与快捷重练', wrongBefore.rows === 1 && wrongBefore.quick, JSON.stringify(wrongBefore));
  await page.evaluate(() => {
    const details = document.querySelector('.pwa-wrongbook');
    if (details) details.open = true;
    const btn = [...document.querySelectorAll('.pwa-wrongbook .pwa-wrong-row button')].find(item => item.textContent.trim() === '移出');
    btn?.click();
  });
  await sleep(120);
  const wrongAfter = await page.evaluate(() => ({ details: !!document.querySelector('.pwa-wrongbook'), quick: !!document.getElementById('offlineQuizWrong'), stored: Object.keys(window.__storeJson('code-judge:offline-quiz')?.stats?.wrongBook || {}).length }));
  check('移出错题本后同步更新界面与存储', wrongAfter.details === false && wrongAfter.quick === false && wrongAfter.stored === 0, JSON.stringify(wrongAfter));

  /* 记忆卡：分组、复习、评分、键盘、进度与历史 */
  await page.evaluate(() => document.getElementById('offlineTabCards').click());
  await page.waitForFunction(() => !document.getElementById('panelCards').hidden && !!document.getElementById('offlineCardsStart'));
  const cardsInit = await page.evaluate(() => ({
    text: document.getElementById('offlineCards').innerText,
    chips: document.querySelectorAll('#offlineCards .pwa-chip').length,
    start: document.getElementById('offlineCardsStart').textContent,
    browse: !!document.querySelector('#offlineCards .pwa-card-browse'),
  }));
  check('记忆卡首页展示 48 张卡片、6 分组与复习入口', cardsInit.text.includes('共 48 张卡片') && cardsInit.chips === 7 && cardsInit.start.includes('开始复习（48 张）') && cardsInit.browse, JSON.stringify(cardsInit).slice(0, 220));
  await page.evaluate(() => document.querySelector('#offlineCards [data-deck="c-basics"]').click());
  await page.waitForFunction(() => document.getElementById('offlineCardsStart')?.textContent.includes('开始复习（8 张）'));
  await page.click('#offlineCardsStart');
  await page.waitForSelector('#offlineCardReveal');
  const card1 = await page.evaluate(() => ({ front: document.getElementById('offlineCardFront')?.textContent || '', progress: document.querySelector('#offlineCards .pwa-quiz-progress')?.innerText || '' }));
  check('记忆卡复习展示问题与进度', card1.front.length > 6 && card1.progress.includes('第 1 / 8 张'), JSON.stringify(card1).slice(0, 160));
  await page.click('#offlineCardReveal');
  await page.waitForSelector('#offlineCardBack');
  const cardBack = await page.evaluate(() => ({ back: document.getElementById('offlineCardBack')?.innerText || '', ratings: document.querySelectorAll('#offlineCards .pwa-card-rating').length }));
  check('显示答案后展示解析与三档评分', cardBack.back.includes('答案') && cardBack.ratings === 3, JSON.stringify(cardBack).slice(0, 200));
  await page.click('#offlineCards [data-rating="again"]');
  await page.waitForFunction(() => document.querySelector('#offlineCards .pwa-quiz-progress')?.innerText.includes('第 2 / 8 张'));
  const afterAgain = await page.evaluate(() => window.__storeJson('code-judge:offline-cards'));
  check('评分「不熟」写入进度并按 10 分钟间隔安排', Object.keys(afterAgain?.progress || {}).length === 1
    && Object.values(afterAgain.progress)[0].box === 1 && Object.values(afterAgain.progress)[0].lastResult === 'again', JSON.stringify(afterAgain).slice(0, 200));
  for (let index = 1; index < 8; index += 1) {
    await page.click('#offlineCardReveal');
    await page.waitForSelector('#offlineCards [data-rating="good"]');
    await page.click('#offlineCards [data-rating="good"]');
    await sleep(40);
  }
  await page.waitForSelector('#offlineCardsStart');
  const cardsDone = await page.evaluate(() => ({ text: document.getElementById('offlineCards').innerText, cards: window.__storeJson('code-judge:offline-cards'), startDisabled: document.getElementById('offlineCardsStart')?.disabled }));
  check('完成一轮复习记录历史并更新掌握/到期状态', cardsDone.text.includes('本轮复习完成') && cardsDone.text.includes('最近复习记录')
    && cardsDone.startDisabled === true && cardsDone.cards?.history?.length === 1 && Object.keys(cardsDone.cards.progress).length === 8, JSON.stringify({ disabled: cardsDone.startDisabled }).slice(0, 120));
  await page.evaluate(() => document.querySelector('#offlineCards [data-deck="c-pointer"]').click());
  await page.waitForFunction(() => document.getElementById('offlineCardsStart')?.textContent.includes('开始复习（8 张）'));
  await page.click('#offlineCardsStart');
  await page.waitForSelector('#offlineCardReveal');
  await page.keyboard.press('Space');
  await page.waitForSelector('#offlineCards [data-rating="again"]');
  await page.keyboard.press('1');
  await page.waitForFunction(() => document.querySelector('#offlineCards .pwa-quiz-progress')?.innerText.includes('第 2 / 8 张'));
  const cardsKeyboard = await page.evaluate(() => ({ count: Object.keys(window.__storeJson('code-judge:offline-cards')?.progress || {}).length, backHidden: !document.getElementById('offlineCardBack') }));
  check('记忆卡支持空格显示答案与数字键评分', cardsKeyboard.count === 9 && cardsKeyboard.backHidden, JSON.stringify(cardsKeyboard));
  await page.evaluate(() => { const btn = [...document.querySelectorAll('#offlineCards button')].find(item => item.textContent.trim() === '退出复习'); btn?.click(); });
  await page.waitForSelector('#offlineCardsStart');
  await page.evaluate(() => document.querySelector('#offlineCards [data-deck="all"]').click());
  await page.evaluate(() => { const details = document.querySelector('#offlineCards .pwa-card-browse'); if (details) { details.open = true; details.dispatchEvent(new Event('toggle')); } });
  await page.type('#offlineCardSearch', 'static');
  await sleep(120);
  const browse = await page.evaluate(() => ({ count: document.querySelectorAll('#offlineCardBrowseList .pwa-browse-card').length, text: document.querySelector('#offlineCardBrowseList')?.innerText || '' }));
  check('记忆卡浏览支持搜索', browse.count >= 1 && browse.text.includes('static'), JSON.stringify(browse).slice(0, 160));

  /* 数据与同步：离线提示、策略持久化、备份导出与导入 */
  await page.evaluate(() => document.getElementById('offlineTabSync').click());
  await page.waitForFunction(() => !document.getElementById('panelSync').hidden && !!document.getElementById('offlineSyncNow'));
  const syncInit = await page.evaluate(() => ({ text: document.getElementById('offlineSync').innerText, dotHidden: document.getElementById('offlineTabSyncDot')?.hidden }));
  check('未登录时同步页给出登录提示并展示本机数据统计', syncInit.text.includes('未登录') && syncInit.text.includes('本机数据') && syncInit.text.includes('导出本机备份') && syncInit.dotHidden === false, JSON.stringify({ dot: syncInit.dotHidden, text: syncInit.text.slice(0, 120) }).slice(0, 220));
  await page.select('#offlineSyncPolicy', 'local');
  await sleep(100);
  const settings1 = await page.evaluate(() => ({ settings: window.__storeJson('code-judge:offline-settings'), text: document.getElementById('offlineSyncStatus')?.textContent || '' }));
  check('冲突策略选择持久化到本机设置', settings1.settings?.conflictPolicy === 'local' && settings1.text.includes('以本地为准'), JSON.stringify(settings1));
  await page.click('#offlineSyncNow');
  await sleep(150);
  const syncAttempt = await page.evaluate(() => document.getElementById('offlineSyncStatus')?.textContent || '');
  check('未登录时点击立即同步给出提示', syncAttempt.includes('登录') || syncAttempt.includes('离线'), syncAttempt);
  const waitForFile = async (matcher, timeoutMs = 5000) => {
    const { readdir } = await import('node:fs/promises');
    const startAt = Date.now();
    while (Date.now() - startAt < timeoutMs) {
      const files = await readdir(downloadDir).catch(() => []);
      const ready = files.find(name => !name.endsWith('.crdownload') && matcher(name));
      if (ready) return ready;
      await sleep(100);
    }
    return null;
  };
  await page.click('#offlineSyncExport');
  const backupName = await waitForFile(name => name.startsWith('offline-backup-') && name.endsWith('.json'));
  let backupData = null;
  try { backupData = JSON.parse(await readFile(path.join(downloadDir, backupName), 'utf8')); } catch { backupData = null; }
  check('导出本机备份为合法 JSON 快照', !!backupName && backupData?.kind === 'code-judge-offline-workspace' && backupData.version === 2
    && backupData.drafts.drafts.length === 3 && backupData.quiz.history.length >= 4 && Object.keys(backupData.cards.progress).length === 9, JSON.stringify({ backupName, drafts: backupData?.drafts?.drafts?.length }).slice(0, 220));
  const importSyncHandle = await page.$('#offlineSyncImportFile');
  await importSyncHandle.uploadFile(path.join(downloadDir, backupName));
  await page.waitForFunction(() => (document.getElementById('offlineSyncStatus')?.textContent || '').includes('已导入备份'), { timeout: 10000 });
  const importedSync = await page.evaluate(() => ({ status: document.getElementById('offlineSyncStatus')?.textContent || '', drafts: window.__storeJson('code-judge:offline-drafts')?.drafts?.length }));
  check('导入备份文件合并本机数据并提示', importedSync.status.includes('已导入备份') && importedSync.drafts >= 3, JSON.stringify(importedSync).slice(0, 200));

  /* 键盘切换页签 */
  await page.evaluate(() => document.getElementById('offlineTabDrafts').focus());
  await page.keyboard.press('ArrowRight');
  const afterArrow = await page.evaluate(() => ({ selected: document.querySelector('[data-offline-tab][aria-selected="true"]').dataset.offlineTab, focus: document.activeElement?.dataset?.offlineTab, hash: location.hash }));
  check('页签支持方向键切换并更新地址哈希', afterArrow.selected === 'reference' && afterArrow.focus === 'reference' && afterArrow.hash === '#reference', JSON.stringify(afterArrow));

  /* 移动端布局 */
  for (const [name, width, height] of [['390', 390, 844], ['360', 360, 740]]) {
    await page.setViewport({ width, height });
    await page.evaluate(() => document.getElementById('offlineTabDrafts').click());
    await sleep(350);
    const mobile = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      cardRight: Math.round(document.querySelector('.pwa-offline-card').getBoundingClientRect().right),
      width: window.innerWidth,
      listCols: getComputedStyle(document.querySelector('.pwa-desk-drafts')).gridTemplateColumns.split(' ').length,
      tabScroll: document.querySelector('.pwa-tabs').scrollWidth <= document.querySelector('.pwa-tabs').clientWidth + 1,
    }));
    check(`${name}px 草稿页无横向溢出且单列`, mobile.overflow <= 1 && mobile.listCols === 1 && mobile.cardRight <= mobile.width + 1, JSON.stringify(mobile));
  }
  await page.evaluate(() => document.getElementById('offlineTabQuiz').click());
  await sleep(300);
  const mobileQuiz = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth - window.innerWidth }));
  check('390px 自测页无横向溢出', mobileQuiz.overflow <= 1, JSON.stringify(mobileQuiz));
  for (const [label, id] of [['记忆卡', 'offlineTabCards'], ['同步', 'offlineTabSync']]) {
    await page.evaluate(tabId => document.getElementById(tabId).click(), id);
    await sleep(220);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`390px ${label}页无横向溢出`, overflow <= 1, String(overflow));
  }
  check('页面无脚本错误', errors.length === 0, errors.join(' | '));

  /* 旧版单草稿迁移（先关闭前一个标签页，避免多标签页 storage 同步干扰预置数据） */
  await page.close();
  const page2 = await browser.newPage();
  const errors2 = [];
  page2.on('pageerror', error => errors2.push(error.message));
  page2.on('dialog', dialog => dialog.accept().catch(() => {}));
  await page2.setViewport({ width: 1280, height: 900 });
  await page2.evaluateOnNewDocument(() => {
    if (sessionStorage.getItem('seeded-legacy')) return;
    sessionStorage.setItem('seeded-legacy', '1');
    localStorage.removeItem('code-judge:offline-drafts');
    localStorage.setItem('code-judge:offline-draft', JSON.stringify({ code: 'legacy code', language: 'c', savedAt: Date.now() }));
  });
  await page2.goto(base + '/offline.html', { waitUntil: 'networkidle0' });
  await unlockOffline(page2);
  await sleep(300);
  const migrated = await page2.evaluate(() => ({ code: document.getElementById('offlineCode').value, lang: document.getElementById('offlineLanguage').value, legacy: localStorage.getItem('code-judge:offline-draft'), store: window.__storeJson('code-judge:offline-drafts')?.version, status: document.getElementById('offlineStatus').textContent }));
  check('旧版单草稿自动迁移为新仓库', migrated.code === 'legacy code' && migrated.lang === 'c' && migrated.legacy === null && migrated.store === 3 && migrated.status.includes('已恢复本机草稿'), JSON.stringify(migrated));

  const failed = results.filter(item => !item.ok);
  console.log(`\n离线工作台浏览器回归通过：${results.length - failed.length}/${results.length} 项断言`);
  if (failed.length) process.exitCode = 1;
} catch (error) {
  console.error('离线工作台浏览器回归异常：', error);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
  await rm(tmp, { recursive: true, force: true });
  await rm(downloadDir, { recursive: true, force: true });
}
