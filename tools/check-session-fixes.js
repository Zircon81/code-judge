/**
 * 本轮体验修复的回归：
 *   ① 名单 CSV 导出带 BOM、公式注入防护、往返解析一致
 *   ② 文件解析：xlsx 工作表按数值排序、epub 自然排序、UTF-16BE 奇数字节不崩、截断省略字数准确
 *   ③ 关键修复点的接线断言（401 全局处理、跨标签页退出、判题/试运行结果不串题、草稿补发、
 *      实时连接竞态、心跳时间段持久化、监考面板刷新不冲掉编辑/保留展开与滚动、错题卷按时间戳取最新）
 * 用法：node tools/check-session-fixes.js
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRoster, rosterCsv, rosterTemplate } from '../server/roster.js';
import { parseAttachment, preprocessText } from '../server/file-input.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');

/* ---------------- ① 名单 CSV ---------------- */
{
  const csv = rosterCsv(
    [
      { id: 'u1', username: 'alice', nickname: '=HYPERLINK("http://x")' },
      { id: 'u2', username: 'bob', nickname: '-2+3' },
      { id: 'u3', username: '-1e3', nickname: '张三' },
      { id: 'u4', username: 'carol', nickname: '普通姓名' },
    ],
    [{ id: 'c1', name: '软件1班', members: ['u1', 'u2', 'u3'] }],
  );
  assert.equal(csv.charCodeAt(0), 0xFEFF, '名单 CSV 应以 UTF-8 BOM 开头，Excel/WPS 打开中文才不乱码');
  assert.ok(csv.includes("'=HYPERLINK"), '以 = 开头的昵称应加单引号防公式注入');
  assert.ok(csv.includes("'-2+3"), '以 -数字 开头的昵称应加单引号防公式注入');
  const parsed = parseRoster(csv);
  assert.deepEqual(parsed.errors, [], '导出后再导入不应报错：' + parsed.errors.join('；'));
  const byName = new Map(parsed.accounts.map(a => [a.username, a]));
  assert.deepEqual([...byName.keys()].sort(), ['-1e3', 'alice', 'bob', 'carol'], '导出→导入应保持用户名一致（含 -1e3）');
  assert.equal(byName.get('alice').nickname, '=HYPERLINK("http://x")', '导入应还原被转义的昵称');
  assert.equal(byName.get('bob').nickname, '-2+3', '导入应还原 -数字 昵称');
  assert.equal(byName.get('carol').nickname, '普通姓名');
  assert.deepEqual([...parsed.classes.get('软件1班')].sort(), ['-1e3', 'alice', 'bob'], '班级归属应保持');
  const template = rosterTemplate();
  assert.equal(template.charCodeAt(0), 0xFEFF, '导入模板同样带 BOM');
  assert.equal(parseRoster(template).errors.length, 0, '模板可被自身解析');
}

/* ---------------- ② 文件解析 ---------------- */
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return (~c) >>> 0;
}
/** 构造仅用 stored（不压缩）的最小 ZIP，供内置 readZip 读取。 */
function zipStored(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.from(text, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

{
  /* xlsx：无 workbook.xml 时按 sheet 编号数值排序（sheet2 应在 sheet10 前） */
  const sheetXml = (value) => `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${value}</t></is></c></row></sheetData></worksheet>`;
  const xlsx = zipStored([
    ['xl/worksheets/sheet1.xml', sheetXml('SHEET-ONE')],
    ['xl/worksheets/sheet10.xml', sheetXml('SHEET-TEN')],
    ['xl/worksheets/sheet2.xml', sheetXml('SHEET-TWO')],
  ]);
  const [st, xres] = await parseAttachment({ name: 'order.xlsx', data: xlsx.toString('base64') });
  assert.equal(st, 200, 'xlsx 应解析成功：' + JSON.stringify(xres));
  const p1 = xres.text.indexOf('SHEET-ONE');
  const p2 = xres.text.indexOf('SHEET-TWO');
  const p10 = xres.text.indexOf('SHEET-TEN');
  assert.ok(p1 >= 0 && p2 > p1 && p10 > p2, 'xlsx 工作表应按编号数值顺序输出（1 → 2 → 10）：' + xres.text.slice(0, 200));
}

{
  /* epub：章节按自然顺序（chapter2 在 chapter10 前） */
  const page = (value) => `<html><body><p>${value}</p></body></html>`;
  const epub = zipStored([
    ['chapter1.xhtml', page('CH-ONE')],
    ['chapter10.xhtml', page('CH-TEN')],
    ['chapter2.xhtml', page('CH-TWO')],
  ]);
  const [st, eres] = await parseAttachment({ name: 'book.epub', data: epub.toString('base64') });
  assert.equal(st, 200, 'epub 应解析成功：' + JSON.stringify(eres));
  const a = eres.text.indexOf('CH-ONE');
  const b = eres.text.indexOf('CH-TWO');
  const c = eres.text.indexOf('CH-TEN');
  assert.ok(a >= 0 && b > a && c > b, 'epub 章节应按自然顺序输出（1 → 2 → 10）：' + eres.text.slice(0, 160));
}

{
  /* UTF-16BE 奇数字节（文件末尾截断）不应抛错 */
  const odd = Buffer.from([0xFE, 0xFF, 0x00, 0x41, 0x00]);
  const [st, res] = await parseAttachment({ name: 'odd.txt', data: odd.toString('base64') });
  assert.equal(st, 200, 'UTF-16BE 奇数字节应可读而非报错：' + JSON.stringify(res));
  assert.ok(res.text.startsWith('A'), 'UTF-16BE 内容应正确解码：' + JSON.stringify(res.text));
}

{
  /* 截断说明里的省略字数 = 实际被省略的字符数（不是 原文长度 - maxChars） */
  const source = 'a'.repeat(1600) + '\n\n\n' + 'b'.repeat(1600);
  const cut = preprocessText(source, { maxChars: 500, kind: 'text' });
  assert.equal(cut.truncated, true);
  const marker = cut.text.match(/\n…（中间省略 (\d+) 字）…\n/);
  assert.ok(marker, '截断文本应带省略说明：' + cut.text.slice(0, 80));
  const markerStart = cut.text.indexOf(marker[0]);
  const headLen = markerStart;
  const tailLen = cut.text.length - (markerStart + marker[0].length);
  assert.equal(Number(marker[1]), source.length - headLen - tailLen, '省略字数应等于实际省略的字符数');
  assert.ok(cut.text.length <= 500, '截断结果不应超过 maxChars：' + cut.text.length);
}

/* ---------------- ③ 关键修复接线 ---------------- */
{
  const api = read('public/js/api.js');
  assert.ok(api.includes("window.dispatchEvent(new CustomEvent('pyexam:unauthorized'"), 'api 请求应在带令牌的 401 时派发会话失效事件');
  assert.ok(api.includes("!pathname.startsWith('/auth/')") && api.includes("pathname !== '/security/telemetry'"), '登录/注册与安全遥测的 401 不应触发全局登出');
  assert.ok(api.includes('export function putDraftKeepalive'), '应提供页面关闭时的草稿补发接口');
  assert.ok(api.includes('keepalive: true'), '草稿补发应使用 fetch keepalive');

  const main = read('public/js/main.js');
  assert.ok(main.includes("window.addEventListener('pyexam:unauthorized'"), '主界面应监听会话失效事件');
  assert.ok(main.includes("window.addEventListener('storage'") && main.includes("event.key !== 'pyexam_remember'"), '退出登录应同步到其他持有同一令牌的标签页');
  assert.ok(main.includes('function leaveForAuth') && main.includes('stopExamPresence'), '会话失效离开时应停掉心跳/违规监听');
  assert.ok(main.includes('const sameTarget = currentQuestion()?.id === submittedQuestion.id && currentLang() === submittedLanguage;'), '判题结果应校验提交时的题目与语言');
  assert.ok(main.includes('if (sameTarget) ui.renderJudgeResults(result, submittedQuestion, modeling);'), '切题后不得把上一题结果渲染到当前题');
  assert.ok(main.includes('state.solutions[solutionKey(submittedQuestion.id, submittedLanguage)]'), '参考答案缓存应使用提交时的语言');
  assert.ok(main.includes('上一题试运行完成'), '试运行返回时若已切题/切语言应丢弃显示');
  assert.ok(main.includes('flushPendingDrafts') && main.includes("window.addEventListener('pagehide'"), '页面隐藏/关闭应补发待推送草稿');
  assert.ok(main.includes('pushDraftSoon(q.id, draftLang, editor.getValue(), $(\'stdin\').value)'), '修改自定义输入也应推送服务端草稿');
  assert.ok(main.includes('const pendingDrafts = new Map();'), '待推送草稿应记录内容以便补发');

  const admin = read('public/js/admin.js');
  assert.ok(admin.includes("window.addEventListener('pyexam:unauthorized'"), '后台页面应处理会话中途失效');

  const rt = read('public/js/realtime.js');
  assert.ok(rt.includes('if (ws !== socket) return;'), '旧连接的 close 不能影响新连接');
  assert.ok(rt.includes('if (next === token && socket) return;'), '换令牌应重新建立实时连接');

  const presence = read('public/js/exam-presence.js');
  assert.ok(presence.includes('同样要落 sessionStorage'), '每题停留期间应持续持久化 lastAt');

  const mon = read('public/js/exam-monitor.js');
  assert.ok(mon.includes('const ready = screenCache.key === key && !!screenCache.url;'), '投屏图片只应复用同一帧的缓存，避免显示上一位考生的画面');
  assert.ok(mon.includes('markScreenPlaceholder'), '投屏画面缺失时应更新占位提示');
  assert.ok(mon.includes('if (!settings.open && (manual || policyChanged)) rules(manual);'), '规则表单展开时刷新不应冲掉未保存的编辑');
  assert.ok(mon.includes('if (sameStudent && prevLedgerOpen) ledger.open = true;'), '自动刷新应保留逐笔处罚的展开状态');
  assert.ok(mon.includes('if (sameStudent) timelineList.scrollTop = prevTimelineScroll;'), '自动刷新应保留答题时间线滚动位置');
  assert.ok(!mon.includes('const box = similarity(() => data, choose);\n        const old = panel.querySelector(\'.monitor-sim\');'), '手动刷新不应重建查重面板清掉结果');

  const learning = read('server/routes/learning.js');
  assert.ok(learning.includes('const newestFirst = [...mine].sort') && learning.includes('(Number(s.ts) || 0) > (Number(prev.ts) || 0)'), '错题卷与最近做过应基于时间戳而非列表顺序');

  const roster = read('server/roster.js');
  assert.ok(roster.includes("return '\\uFEFF' + rows.map"), '名单导出应带 BOM');
  assert.ok(roster.includes('function unescapeCell'), '导入应还原公式防护单引号');
}

/* ---------------- ④ 离线回退与工具链重试 ---------------- */
{
  const { runOnce } = await import('../public/js/judge.js');
  const { state } = await import('../public/js/state.js');
  const prevOnline = state.serverOnline;
  const prevReach = state.serverReachable;
  state.serverOnline = false;
  state.serverReachable = false;
  try {
    const result = await runOnce('print(1)', '', {
      run: async () => ({ out: '1', err: '', exit: 0, ms: 1 }),
    }, 'python', false);
    assert.equal(result.out, '1', '离线时试运行应回退到浏览器内执行器并返回结果');
    assert.equal(result.source, 'browser');
  } finally {
    state.serverOnline = prevOnline;
    state.serverReachable = prevReach;
  }

  /* C/C++ 工具链加载失败后应终止旧 worker 且允许重试 */
  const prevWorker = globalThis.Worker;
  let created = 0;
  const workers = [];
  class FakeWorker {
    constructor(url) {
      created += 1;
      this.url = url;
      this.terminated = false;
      this.onmessage = null;
      this.onerror = null;
      workers.push(this);
    }
    postMessage(msg) {
      if (msg && msg.action === 'init') {
        setTimeout(() => { if (this.onmessage) this.onmessage({ data: { type: 'error', message: '下载中断' } }); }, 5);
      }
    }
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = FakeWorker;
  try {
    const { createClangRunner } = await import('../public/js/runner.js?retry-probe=' + Date.now());
    const runner = createClangRunner({});
    await assert.rejects(() => runner.run('int main(){}', '', 'c'), /下载中断/);
    assert.equal(created, 1, '首次加载应创建一个 worker');
    assert.equal(workers[0].terminated, true, '加载失败应终止旧 worker');
    await assert.rejects(() => runner.run('int main(){}', '', 'c'), /下载中断/);
    assert.equal(created, 2, '工具链加载失败后再次运行必须创建新 worker 重试，而不是复用失败结果');
  } finally {
    if (prevWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = prevWorker;
  }
}

/* ---------------- ⑤ 流式请求会话失效、思考块收尾与工作台提示 ---------------- */
{
  const judge = read('public/js/judge.js');
  assert.equal((judge.match(/signal\?\.throwIfAborted\(\)/g) || []).length, 2, 'runOnce 不应引用作用域外的 signal（只应在 judgeQuestion 内使用）');
  const runner = read('public/js/runner.js');
  assert.ok(runner.includes('const abortLoad = error =>') && runner.includes('dead?.terminate()'), 'C/C++ 工具链加载失败应复位状态并终止旧 worker');
  assert.ok(runner.includes('const clear = () => { if (loading === loadTask) loading = null; };'), '加载 Promise 结束后应清空 loading 以允许重试');

  const api = read('public/js/api.js');
  assert.ok(api.includes('function notifyUnauthorized(pathname, data)'), '401 通知应抽成公共函数供普通请求/流式/下载共用');
  assert.ok(api.includes('if(res.status===401&&token)notifyUnauthorized(pathname,data);'), 'AI 流式请求遇到 401 应同样触发会话失效处理');
  assert.ok(api.includes("throw Object.assign(Error(data?.error||('HTTP '+res.status)),{status:res.status,data});"), '流式请求错误应保留 status/data');
  assert.ok(api.includes("throw new Error(data?.error || data?.message || text || 'HTTP ' + res.status);"), 'CSV 下载失败应解析服务端错误信息而不是直接显示 JSON');

  const tutor = read('public/js/tutor.js');
  assert.ok(tutor.includes('停止生成同样要结束思考块'), '停止生成时应把思考块置为完成态');

  const studio = read('public/js/ai-studio.js');
  assert.ok(studio.includes('function blockedByBusy()'), '工作台应提供生成中切换话题的统一提示');
  assert.ok(studio.includes('正在生成回答，请先点击「停止」或等待完成后再切换话题'), '生成中切换话题应给出明确提示');
  assert.ok((studio.match(/blockedByBusy\(\)/g) || []).length >= 5, '工作台最近话题/话题列表/搜索命中/新建都应使用该提示');
  assert.ok(studio.includes('const ok = await paint(true);') && studio.includes('读取记忆与偏好失败，学情画像未更新'), '学情画像重新统计失败时不应提示已成功');
  assert.ok(studio.includes('学情画像读取失败，请点击「重新统计」重试。'), '学情画像读取失败应与暂无数据区分');

  const nui = read('public/js/notify-ui.js');
  assert.ok(nui.includes("'昨天 ' + clock") && nui.includes('更早的通知必须带日期'), '跨天通知应显示昨天/日期，而不是只显示时间');
}

/* ---------------- ⑥ 交卷失败恢复、多端提醒节流、通知历史归属与后台账号级设置 ---------------- */
{
  const main = read('public/js/main.js');
  assert.ok(main.includes('let finishingExam = false;') && main.includes('if (state.mode !== \'exam\' || finishingExam) return;'), '交卷应防并发重复提交');
  assert.ok(main.includes('await finishExam(false);') && main.includes('if (btn) btn.disabled = false;'), '确认交卷按钮在失败后必须恢复可点');
  assert.ok(main.includes("const submitBtn = $('submitNow');") && main.includes('if (submitBtn) submitBtn.disabled = false;'), '重新打开交卷确认框时应重置按钮禁用态');
  assert.ok(main.includes('Date.now() - lastAutoSubmitAt < CONFIG.finishRetryMs'), '自动交卷失败重试应节流（CONFIG.finishRetryMs），不能在时钟归零时每秒重复请求');
  assert.ok(main.includes('err?.status === 409') && main.includes('await syncServerMode(await api.getMode()); return;'), '服务端已无考试时交卷失败应按最新模式恢复，而不是重新拉回考试态');
  assert.ok(main.includes('交卷前已经停掉了监考拦截') && main.includes('guard.start(state.exam.id +'), '交卷失败后应恢复监考拦截');
  assert.ok(main.includes('if (res.conflict && !prev.conflict)'), '多端冲突只在刚出现时提醒一次，避免每 10 秒心跳都弹通知');

  const notify = read('public/js/notify.js');
  assert.ok(notify.includes('onSettingsChange') && notify.includes('export function reloadLog()'), '通知历史应在账号设置同步后重新载入（reloadLog）');
  assert.ok(notify.includes("changed.includes('notifyLog')"), '服务端/其他标签页写回 notifyLog 时应刷新内存中的通知历史');

  const admin = read('public/js/admin.js');
  assert.ok(admin.includes('state as appState'), '后台应把当前管理员写入共享用户态，避免设置落在 anon 名下');
  assert.ok(admin.includes('appState.user = me;') && admin.includes('syncNotifyPref(me.id)') && admin.includes('syncSettings()'), '后台登录后应同步账号主题/设置与通知偏好');

  const mon = read('public/js/exam-monitor.js');
  assert.ok(mon.includes('if (!panel.isConnected) { stopAuto(); return; }'), '监考面板从文档移除后应自动停掉 5 秒轮询，避免定时器泄漏');

  const eg = read('public/js/exam-guard.js');
  assert.ok(eg.includes('let fullscreenSeen = false;') && eg.includes('if (document.fullscreenElement) { fullscreenSeen = true; return; }'), '退出全屏检测应以「确实进入过全屏」为前提，避免启动或迟到事件误报');
  assert.ok(mon.includes('if (sameStudent && !revealSelection) list.scrollTop = prevListScroll;'), '监考面板自动刷新应保留考生列表的滚动位置，不能每次拽回选中项');

  const auth = read('server/auth.js');
  assert.ok(auth.includes('async function changePasswordUnlocked({ userId, sessionId, oldPassword, newPassword, device = {} })') && auth.includes('const issued = await issueToken(user, device);'), '改密重签的会话应保留设备信息（在线设备与会话漂移校验依赖它）');

  const fav = read('server/favorites.js');
  assert.ok(fav.includes('const writeGate = createGate(1);') && fav.includes('return writeGate.run(async () => {'), '收藏切换应串行写盘，避免并发请求丢更新或争抢临时文件');
  const paps = read('server/papers.js');
  assert.ok(paps.includes("import { createGate } from './gate.js';") && paps.includes('return writeGate.run(async () => {'), '卷子存档保存/删除应串行写盘');
  const examSrc = read('server/exam.js');
  assert.ok(examSrc.includes("const clash = list.find(e => e.id !== exam.id && !e.unlimited") && examSrc.includes("&& statusOf(e, now) !== 'ended'"), '修改未开始考试时间时，冲突检查应排除已结束考试与自测卷');

  assert.ok(main.includes('let pendingNote = null;') && main.includes('function flushNoteSave(') && main.includes('if (pendingNote && pendingNote.questionId !== questionId) {'), '笔记保存应固定题号与内容快照并在切题/换题时补发，避免防抖期间切题串题');
  assert.ok((main.match(/flushNoteSave\(/g) || []).length >= 5, '切题、隐藏、关闭与切题输入都应触发笔记补发');
  assert.ok(main.includes('flushNoteSave({ keepalive: true })'), '页面关闭/隐藏前应以 keepalive 补发笔记');
  const apiSrc = read('public/js/api.js');
  assert.ok(apiSrc.includes('export function saveNoteKeepalive(questionId, note, solution = \'\')') && apiSrc.includes("fetch(CONFIG.apiBase + '/notes'"), '应提供笔记 keepalive 补发接口供关页时使用');

  const backup = read('server/backup.js');
  for (const name of ['reviews.json', 'ai-user-keys.json']) {
    const fullList = backup.slice(backup.indexOf('const FULL_FILES'), backup.indexOf('const DAILY_FILES'));
    const dailyList = backup.slice(backup.indexOf('const DAILY_FILES'), backup.indexOf('const SECRETS'));
    assert.ok(fullList.includes(name) && dailyList.includes(name), `备份应包含 ${name}（错因复习/个人 API 配置），否则恢复后丢失`);
  }
  const fullList = backup.slice(backup.indexOf('const FULL_FILES'), backup.indexOf('const DAILY_FILES'));
  assert.ok(fullList.includes('ai-config.json'), '整站快照应包含 ai-config.json，否则恢复后 AI 调度与外部服务商配置回到默认值');
}

/* ---------------- ⑦ C/C++ 报错行、Python 加载重试与备份清单 ---------------- */
{
  const { extractErrorLine } = await import('../public/js/judge.js');
  assert.equal(extractErrorLine('Traceback (most recent call last):\n  File "/tmp/pyexam-x/main.py", line 4, in <module>\nNameError: x'), 4, 'Python traceback 行号应继续识别');
  assert.equal(extractErrorLine('  File "main.py", line 7'), 7, '浏览器内 Pyodide 的 main.py 行号应识别');
  assert.equal(extractErrorLine('main.c:12:5: error: expected declaration specifiers'), 12, 'gcc C 编译错误应识别行号');
  assert.equal(extractErrorLine('/tmp/build/main.cpp:7:1: fatal error: iostream: No such file'), 7, 'clang/g++ C++ 编译错误应识别行号');
  assert.equal(extractErrorLine('C:\\work\\main.cpp:9:3: error: use of undeclared identifier'), 9, '带盘符路径的 C++ 编译错误应识别行号');
  assert.equal(extractErrorLine('main.c:12:5: warning: unused variable'), 0, 'warning 不应标红');
  assert.equal(extractErrorLine('编译失败（无输出）'), 0, '无行号时返回 0');

  /* Python 浏览器内执行器：加载失败（含 Worker 构造同步抛错）后必须能重试 */
  const prevWorker = globalThis.Worker;
  let pyCreated = 0;
  class FakePyWorker {
    constructor() {
      pyCreated += 1;
      if (pyCreated === 1) throw new Error('worker 被禁止');
      this.onmessage = null;
      this.onerror = null;
    }
    postMessage(msg) {
      if (msg && msg.action === 'init') setTimeout(() => this.onmessage?.({ data: { action: 'ready' } }), 5);
      if (msg && msg.action === 'run') setTimeout(() => this.onmessage?.({ data: { action: 'result', id: msg.id, out: 'py-ok', err: '', exit: 0, ms: 1 } }), 5);
    }
    terminate() {}
  }
  globalThis.Worker = FakePyWorker;
  try {
    const { createRunner } = await import('../public/js/runner.js?py-retry=' + Date.now());
    const py = createRunner({});
    await assert.rejects(() => py.run('print(1)', ''), /创建运行环境失败/);
    assert.equal(pyCreated, 1, '首次创建 Python worker 失败');
    const out = await py.run('print(1)', '');
    assert.equal(out.out, 'py-ok', 'Python 加载失败后应能重新创建 worker 重试，而不是一直复用 rejected Promise');
    assert.equal(pyCreated, 2, '重试应创建新的 worker');
  } finally {
    if (prevWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = prevWorker;
  }
}

/* ---------------- ⑧ 草稿 stdin 恢复键、提醒标记共用、CSV 防护与名单修改 ---------------- */
{
  const mainSrc = read('public/js/main.js');
  const apiNow = read('public/js/api.js');

  /* 服务端草稿键是 qid:lang，本地 stdin 按题号存 —— 恢复时要剥掉语言后缀 */
  assert.ok(mainSrc.includes("const qid = key.includes(':') ? key.slice(0, key.lastIndexOf(':')) : key;")
    && mainSrc.includes('state.stdinDrafts[qid] = val.stdin;')
    && mainSrc.includes("const s = stdinFor(q.id);"),
    '跨 origin 恢复草稿时应把 stdin 写到题号键并同步到输入框（原来写到 qid:lang 键，界面读不到）');

  /* 作业提醒：服务端只在送达时落标记，前端读服务端标记并回写 */
  const rem = read('server/reminder.js');
  assert.ok(rem.includes('const delivered = Number(push(userId, {') && rem.includes('if (!delivered) continue;'),
    '作业提醒只有实际送达连接时才写标记，未送达不落标记（否则离线学生永远收不到）');
  assert.ok(rem.includes('export async function marksForUser(userId)') && rem.includes('export function markReminded(assignmentId, userId, stage)'),
    '提醒模块应提供按用户查询与回写标记的接口');
  const learning = read('server/routes/learning.js');
  assert.ok(learning.includes('const reminded = await marksForUser(req.user.id)')
    && learning.includes('reminded: reminded[a.id] || {}')
    && learning.includes("parts[2] === 'reminded'") && learning.includes('await markReminded(a.id, req.user.id, stage)'),
    '作业列表应带服务端已提醒档位，并提供前端回写标记接口');
  assert.ok(apiNow.includes('export function markAssignmentReminded(id, stage)'), '前端 API 应提供提醒标记回写方法');
  assert.ok(mainSrc.includes('const serverReminded = a.reminded && typeof a.reminded === \'object\' ? a.reminded : {};')
    && mainSrc.includes('if (reminded[mark] || serverReminded[s.key]) continue;')
    && mainSrc.includes('api.markAssignmentReminded?.(a.id, s.key)'),
    '前端补发提醒前应跳过服务端已提醒档位，并在补发后回写标记');
  const realtime = read('public/js/realtime.js');
  assert.ok(realtime.includes("key: 'asg-' + msg.assignmentId + ':' + msg.stage") && realtime.includes('dedupeMs: 60000'),
    '实时推送与前端补发应使用同一个通知键与去重窗口，避免同时到达时弹两条');

  /* 班级学情 CSV：公式注入防护 + 本地日期 */
  const adminNow = read('public/js/admin.js');
  const cellFn = adminNow.slice(adminNow.indexOf('function analyticsCsvCell(value)'), adminNow.indexOf('function exportClassAnalyticsCsv()'));
  assert.ok(cellFn.includes("/^\\s*[=+\\-@]/"),
    '导出班级学情 CSV 的单元格应做公式注入防护（账号/昵称以 = + - @ 开头时加前缀）');
  assert.ok(!adminNow.includes('toISOString().slice(0, 10)'), '后台导出的日期应按本地时区格式化，不能用 UTC 的 toISOString');

  /* 服务端文件名日期按本地时区 */
  for (const file of ['server/routes/admin/classes.js', 'server/routes/admin/exams.js', 'server/routes/admin/assignments.js']) {
    const src = read(file);
    assert.ok(!src.includes('toISOString().slice(0, 10)') && src.includes('const localStamp = (d = new Date()) => {'),
      `${file} 的文件名日期应按服务器本地时区生成`);
  }

  /* 修改作业名单：PATCH 支持 classIds，且拒绝全部失效的名单 */
  const asgSrc = read('server/assignment.js');
  assert.ok(asgSrc.includes('if (patch.classIds !== undefined) {')
    && asgSrc.includes('item.classIds = Array.isArray(patch.classIds)'),
    'updateAssignment 应支持修改 classIds（原来只认 assignees，PATCH 传班级被静默忽略）');
  const asgRoute = read('server/routes/admin/assignments.js');
  assert.ok(asgRoute.includes('patch.classIds = body.classIds.map(String).filter(Boolean).filter(id => alive.has(id));')
    && asgRoute.includes("选中的人或班级都不存在了（可能刚被删除），请刷新后重选"),
    '修改名单时应过滤失效账号/班级，全部失效时报错而不是落成空数组（空等于布置给全体）');

  /* 历史成绩兼容旧数据缺少 questionIds */
  assert.ok(read('server/exam.js').includes('questionCount: (e.questionIds || []).length || questions.length'),
    '历史考试列表应对缺少 questionIds 的旧数据做空值保护');
}

console.log(JSON.stringify({ ok: true, fixes: ['roster-csv', 'file-input-order', 'utf16be', 'omission-count', 'offline-run', 'clang-retry', 'stream-401', 'tutor-reasoning', 'studio-busy', 'submit-recovery', 'notify-log', 'admin-scope', 'stdin-draft', 'reminder-marks', 'csv-formula', 'assignment-classIds', 'wiring'] }));
