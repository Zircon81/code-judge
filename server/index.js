/**
 * 机考训练 IDE · 服务端入口
 *
 * 只做三件事：托管静态前端、提供题库、在服务端跑 Python 判题。
 * 零第三方依赖，Node 原生 http 即可启动。
 */
import { createApiRouter } from './routes/index.js';
import http from 'node:http';
import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { existsSync } from 'node:fs';
import { readFile, stat, mkdir, writeFile, realpath, statfs } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { sourceMatches } from './source-match.js';
import { auditLabel } from '../public/js/audit-labels.js';
import { roleLabelOf } from './admin-permissions.js';
import { startAutoBackup } from './auto-backup.js';
import { startScheduler } from './exam-scheduler.js';
import { startRetentionLoop } from './privacy.js';
import { recordAdminEvent } from './admin-events.js';
import { internalId, questionCode } from '../public/js/question-codes.js';
import { registerInstance } from './windows-instance.js';
import { applySecurityHeaders } from './security-headers.js';
import { checkRateLimit } from './rate-limit.js';
import { redactText } from './redact.js';
import { ensureCertificate, PFX_PASSPHRASE } from './cert.js';
import { createDownloadHandler, startDownloadServer, resolveDownloadPort } from './client-download.js';
import {networkIdentity,startDiscovery,startLocalDns} from './pwa-network.js';
import { detectPython, runPython, warmPython, judge } from './judge.js';
import { createGate, judgeConcurrency } from './gate.js';
import { LIMITS, judgeLimits, limitSummary } from './limits.js';
import { availableLanguages, normalizeLanguage, prepare, LANGUAGE_IDS, isolationInfo } from './runtime.js';
import { getJudgeJob, startJudgeJob, summarizeVerdict, validateQuestions } from './judge-jobs.js';
import { listReviews, reviewReasons, saveReviewReason } from './review.js';
import { detectDocker } from './docker.js';
import { buildPaper, buildMockPaper, buildRetryPaper, replaceQuestion } from './paper.js';
import { listPapers, savePaper, deletePaper } from './papers.js';
import { getNote, listNotes, saveNote, initializeNotesStorage } from './notes.js';
import { listFavorites, toggleFavorite } from './favorites.js';
import { buildLeaderboard } from './leaderboard.js';
import {
  BODY_LIMITS, DATA_DIR, HOST_IP, HTTPS, IS_LAN, JUDGE, PORT, RUNTIME, TLS, TRUST_PROXY, clientConfig,
} from './config.js';

/**
 * 判题并发闸门。
 *
 * 一次判题要给每个测试点起一个 Python 进程（串行），不设上限的话
 * 10 个人同时提交就能顶到几十个解释器，机器卡死、所有人一起变慢。
 * 这里限制同时进行的判题任务数，超出的排队等待。
 */
const queueLimits = {
  maxPending: JUDGE.queueMaxPending,
  perKey: JUDGE.queuePerKey,
  waitMs: JUDGE.queueWaitMs,
};
const judgeSlots = judgeConcurrency();
const judgeGate = createGate(judgeSlots, queueLimits);
const judgeProgress = new Map();
const resourceHistory = [];
if(process.env.PYEXAM_TEST_MODE!=='1')setInterval(()=>import('./ai-workspace.js').then(m=>m.tickWorkspace()).catch(e=>console.warn('[AI workspace]',e.message)),RUNTIME.workspaceTickMs).unref();
let lastCpu = null;
function sampleResources() {
  const totals = os.cpus().reduce((sum, cpu) => {
    sum.idle += cpu.times.idle;
    sum.total += Object.values(cpu.times).reduce((a,b)=>a+b,0);
    return sum;
  }, {idle:0,total:0});
  const delta = lastCpu ? totals.total-lastCpu.total : 0;
  const cpu = delta > 0 ? Math.round(100*(1-(totals.idle-lastCpu.idle)/delta)) : null;
  lastCpu = totals;
  const sample={at:Date.now(),cpu,memory:Math.round(100*(1-os.freemem()/os.totalmem())),queue:judgeGate.pending};
  resourceHistory.push(sample);
  if(!process.env.PYEXAM_TEST_MODE)void import('./ai-engine.js').then(async({aiStatus,refreshAIResources})=>{
    await refreshAIResources();
    const ai=aiStatus('admin');
    sample.gpu=ai.gpuMemory?.utilization??null;
    sample.vram=ai.gpuMemory?.total?Math.round(ai.gpuMemory.used/ai.gpuMemory.total*100):null;
    sample.aiQueue=Object.values(ai.queue||{}).reduce((a,b)=>a+b,0);
    sample.aiLatencyMs=ai.metrics?.meanMs??null;
  }).catch(()=>{});
  if(resourceHistory.length>RUNTIME.resourceHistoryLimit)resourceHistory.shift();
}
sampleResources();
setInterval(sampleResources,RUNTIME.resourceSampleMs).unref();

async function queueJudge(req, res, task, onQueue, priority = 1) {
  const controller = new AbortController();
  const cancel = () => controller.abort(new Error('客户端已断开连接'));
  res.once('close', cancel);
  if (res.destroyed) cancel();
  try {
    return await judgeGate.run(task, { key: req.user.id, signal: controller.signal, onQueue, priority });
  } finally {
    res.off('close', cancel);
  }
}

async function readJudgeStatus() {
  const languageStatus = await availableLanguages();
  const iso = await isolationInfo();
  return {
    isolation: iso.kind,
    isolationLabel: iso.label,
    isolationReason: iso.reason,
    languages: languageStatus.map(language => language.name),
    languageStatus,
    queue: { active: judgeGate.active, pending: judgeGate.pending, slots: judgeSlots, ...queueLimits, metrics: judgeGate.metrics },
    timeoutMs: LIMITS.timeoutMs,
    memMb: Math.round(LIMITS.memKb / 1024),
  };
}
import {
  loadQuestions, findQuestion, addSubmission, listSubmissions, countSubmissions, exportSubmissions, initializeSubmissionStorage,
  getSubmission, deleteSubmission, packCode, stats, exportSubmissionsSealed, readSubmissions,
  getSolution, buildQuestionEdit, saveQuestion, saveSolution, publishValidatedQuestions, listMistakes, heatmapForUser,
  importQuestions,  recordPerf, percentileOf,  questionStats,
  loadDrafts, saveDraft,
} from './store.js';
import {
  record as auditRecord, list as auditList, actions as auditActions, verifyChain as auditVerify,
} from './audit.js';
import { handleUpgrade, pushToUser, broadcastQuotaChange, onlineCount, closeAll } from './ws.js';
import {
  initSeal, publicKeyPem, establishSession, dropSession, sessionCount,
  openRequest, sealResponse, hasSession, sealStrict,
} from './seal.js';
import { initVault, vaultReady } from './vault.js';
import { migratePlaintextAtRest } from './plaintext-migration.js';
import { getPref as getNotifyPref, savePref as saveNotifyPref } from './notify-pref.js';
import { getSettings as getUserSettings, saveSettings as saveUserSettings } from './user-settings.js';
import { buildSnapshot, verifySnapshot, restoreSnapshotOnline } from './backup.js';
import { checkIntegrity, updateManifest } from './integrity.js';
import {
  writeBlocked, writeStarted, writeFinished,
  beginDrain, beginSwap, finishReload, abort,
  recoveryPhase, lastRecovery, inFlight,
} from './recovery.js';
import { signCode, verifyCode, openPrivateKey } from './signing.js';
import { fingerprint, embed as embedWatermark, inspect as inspectWatermark, resolve as resolveWatermark } from './watermark.js';
import {
  record as traceRecord, list as traceList, viewers as traceViewers,
} from './trace.js';

/** 题目访问留痕的简写。放在所有 import 之后 —— ESM 里 import 会被提升，
 *  但把 const 夹在 import 中间读起来像是「这条依赖还没引入就用上了」。 */
const traceView = opts => traceRecord(opts);

/**
 * 给一份提交签名。
 *
 * 用该用户的私钥对 (userId, code, ts) 做 ECDSA-SHA256 签名，
 * 返回 `{ signedAt, signature }` 供展开进提交记录。
 *
 * 任何一步失败（用户没密钥、私钥解不开）都返回空对象 ——
 * 签名是「附加保障」，不该因为签不了名就让判题失败。
 *
 * @returns {Promise<{signedAt?:number, signature?:string}>}
 */
async function signSubmission(userId, code, ts) {
  try {
    const user = await findUserById(userId);
    const sealed = user?.signKey?.private;
    if (!sealed) return {};

    const privateKey = openPrivateKey(sealed);
    if (!privateKey) return {};

    const signature = signCode(privateKey, userId, code, ts);
    if (!signature) return {};

    return { signedAt: ts, signature };
  } catch {
    return {};
  }
}

/** 题目访问留痕的简写（两处调用，省一层对象字面量）。 */
import { startReminderLoop, stopReminderLoop, scanOnce, marksForUser, markReminded } from './reminder.js';
import {
  listAssignments, getAssignment, createAssignment, updateAssignment, removeAssignment,
  markSubmitted, recordAssignmentAnswer, progressOf, progressOfUser, isOverdue, settleAssignment, settlementOf, visibleTo, assigneesOf,
} from './assignment.js';
import {
  listClasses, getClass, classesOfUser, membersOfClasses,
  createClass, updateClass, removeClass, changeMembers, pruneMember, decorate,
} from './class.js';
import {
  parseCsv, parseRoster, rosterTemplate, rosterCsv, ensureClassesWithMembers,
} from './roster.js';
import { buildClassAnalytics } from './class-analytics.js';
import {
  getMode, startExam, endExam, recordAnswer, isExamActive, isExamActiveFor,
  listExams, addViolation, examConduct, reviewConduct, buildSummary, getActiveExam, finishForUser, resultForUser, historyForUser, resultsForExam, toCsv, removeExam, updateExam, getExamDetail,
  activeExamFor, comparison, setPolicy, setKnownStudents, findSimilar, questionsForExam, prepareExamQuestions, planExamRejudge, applyExamRejudge,
  applyGeoEnforcement,
} from './exam.js';
import { recordPresence, clearExamPresence } from './exam-presence.js';
import { putScreen, getScreen, clearExamScreen } from './exam-screen.js';
import { checkIpBlock, checkSession } from './security.js';
import {
  register, login, listUsers, setRole, removeUser,
    verifyToken, revokeSession, tokenFromHeader, countUsers, ensureBuiltinAdmin,
    updateNickname, backfillNicknames, resetPassword, changePassword,
    listSessions, kickSession, findUserById, ensureUserKeys,
    COOKIE_NAME,
    } from './auth.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
process.env.PYEXAM_LOCAL_DNS??=HTTPS&&PORT===443?'1':'0';

const runMaintenanceJudge = task => judgeGate.run(task, { key: 'maintenance', priority: 0 });

function requestedLanguages(value) {
  if (value === '' || value === undefined || value === null) return [];
  if (!LANGUAGE_IDS.includes(value)) throw Object.assign(new Error('不支持指定的编程语言'), { status: 400 });
  return [value];
}

/**
 * 进程启动时刻。
 *
 * 后台「系统状态」用它算运行时长。更重要的用途是对照：
 * 改了代码但没重启时，这里和文件的修改时间一比就露馅了 ——
 * 「面板上的数字不对」有相当一部分是旧进程还在跑。
 */
const SERVER_STARTED_AT = Date.now();

/**
 * 监听地址。
 *   默认 lan —— 监听所有网卡，同网段设备可访问。
 *   HOST=local（或 127.0.0.1）—— 退回只允许本机连接。
 *
 * 默认允许局域网设备访问，提交代码需要登录。
 */
const HOST = HOST_IP;

/** 本机所有非回环 IPv4 地址，用于打印局域网访问入口。 */
/**
 * 这个地址是否不该写进证书 SAN。
 *
 * 写进去的代价是：地址一变就得重签服务器证书。而下面这些地址的变化频率
 * 远高于真实网卡 —— 连一次 VPN、开一次 Docker、拔一次网线都会变，
 * 于是「每次换局域网证书都更新」。
 */
function isUnstableAddress(ip) {
  // CGNAT / Tailscale：100.64.0.0/10。同网段的人本来也连不上
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) return true;
  // link-local：系统自动分配，随时会变
  if (/^169\.254\./.test(ip)) return true;
  return false;
}

/** 虚拟网卡：Hyper-V / VMware / VirtualBox / Docker，启停远比物理网卡频繁。 */
const VIRTUAL_NIC = [/^vEthernet/i, /VMware/i, /VirtualBox/i, /^Loopback/i, /^docker/i, /^br-/i];

function lanAddresses() {
  const all = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (isUnstableAddress(info.address)) continue;
      all.push({ name, address: info.address, netmask:info.netmask });
    }
  }

  // 优先只把物理网卡写进证书。虚拟网桥的地址会随宿主组件启停而变，
  // 每变一次就要重签。全被过滤掉时（比如只有 Hyper-V 可用）再退回全部，
  // 否则证书里连一个可用地址都没有。
  const physical = all.filter(a => !VIRTUAL_NIC.some(re => re.test(a.name)));
  return physical.length ? physical : all;
}

const MIME = {
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  /*
   * WebAssembly 必须显式声明，浏览器拒绝错误的 MIME：
   *   "Incorrect response MIME type. Expected 'application/wasm'"
   * 缺这一条时，离线 C/C++ 工具链能下载完却一个字节都编译不了。
   */
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.tar': 'application/x-tar',
};

/**
 * 判题冷却。
 *
 * key = `${userId}:${questionId}`，value = 上次判题的时间戳。
 * 只放内存：重启清零可以接受（没人会掐着重启那一刻刷题），
 * 换来的是零 IO。
 */
const JUDGE_COOLDOWN_MS = JUDGE.cooldownMs;
const judgeCooldown = new Map();

let cooldownTicks = 0;

/**
 * 清掉过期的冷却记录，避免 Map 无限增长。
 *
 * 不是每次都扫 —— 几千条记录时全表遍历会拖慢判题本身。
 * 每 200 次判题扫一遍，10 分钟前的键已经不可能命中，删掉安全。
 */
function pruneCooldown(now) {
  cooldownTicks += 1;
  if (cooldownTicks % JUDGE.cooldownPruneEvery !== 0) return;

  const cutoff = now - JUDGE.cooldownCutoffMs;
  for (const [k, ts] of judgeCooldown) {
    if (ts < cutoff) judgeCooldown.delete(k);
  }
}

const BODY_LIMIT = BODY_LIMITS.defaultBytes;
const CODE_LIMIT = BODY_LIMITS.codeBytes;

function sendJson(res, status, payload, extraHeaders = null) {
  /*
   * 响应加密。
   *
   * 请求带过有效会话（X-Seal-Id）就把整个响应体套信封，
   * 并用 `X-Sealed: 1` 标记 —— 前端据此知道要先解密。
   *
   * `res.__sealReq` 是 onRequest 入口挂上去的（每个请求一个 res，
   * 不会串），比改 100 多处调用点省事得多。
   *
   * 没握手时原样返回明文：测试脚本和旧客户端都还能用。
   */
  const sreq = res.__sealReq;
  const wantsGzip = sreq && /\bgzip\b/i.test(String(sreq.headers['accept-encoding'] || ''));
  const sendJsonText = (text, baseHeaders) => {
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...baseHeaders, ...(extraHeaders || {}) };
    let body = Buffer.from(text, 'utf8');
    if (wantsGzip && body.length >= RUNTIME.responseGzipMinBytes) {
      body = gzipSync(body, { level: RUNTIME.staticGzipLevel });
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
    }
    headers['Content-Length'] = body.length;
    res.writeHead(status, headers);
    res.end(body);
  };
  if (sreq && !res.__noSeal && hasSession(sreq)) {
    const env = sealResponse(sreq, payload);
    if (env) {
      sendJsonText(JSON.stringify({ sealed: env }), { 'X-Sealed': '1' });
      return;
    }
  }
  sendJsonText(JSON.stringify(payload), {});
}

/** 下载 CSV。文件名用 RFC 5987 编码，中文才不会变成乱码。 */
function sendCsv(res, filename, text) {
  sendDownload(res, filename, Buffer.from(text, 'utf8'), 'text/csv; charset=utf-8');
}

/**
 * 触发一次下载。
 *
 * 文件名用 RFC 5987 的 `filename*=UTF-8''`：中文文件名直接写进
 * `filename=` 会在部分浏览器里变成乱码或整串被丢弃。
 *
 * `no-store` 是必须的 —— 备份里是账号和作答记录，
 * 不能让它停在任何一个中间缓存里。
 */
function sendDownload(res, filename, body, type = 'application/octet-stream') {
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': body.length,
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/** 清理旧版会话 Cookie。当前会话使用 Authorization 头。 */
function clearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
}

function sendText(res, status, text, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type });
  res.end(text);
}

async function readBody(req) {
  const body = await parseBody(req);
  // Resolve public identifiers before eligibility checks or storage lookups.
  if (typeof body?.questionId === 'string') body.questionId = internalId(body.questionId);
  if (Array.isArray(body?.questionIds)) body.questionIds = body.questionIds.map(internalId);
  return body;
}

function parseBody(req) {
  const bodyLimit=['/api/p1','/api/knowledge','/api/ai-workspace','/api/chat','/api/chat-stream','/api/offline-sync','/api/admin/restore/verify','/api/admin/restore/apply'].includes(req.url?.split('?')[0])?BODY_LIMITS.largeBytes:BODY_LIMIT;
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > bodyLimit) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});

      /*
       * 信封解密。
       *
       * 客户端握手之后，请求体是 `{ seal: { iv, ct } }` ——
       * 在这里统一拆开，后面所有分支拿到的仍是原来的业务对象，
       * 一行业务代码都不用改。
       *
       * 解不开就退回明文解析：没握手的老客户端、以及测试脚本
       * 直接 POST JSON 的用法都还要能工作。
       */
      if (raw.length < bodyLimit) {
        try {
          const outer = JSON.parse(raw);
          if (outer && typeof outer === 'object' && outer.seal) {
            const opened = openRequest(req, outer);
            if (opened) return resolve(opened);
            if (sealStrict()) {
              return reject(Object.assign(new Error('加密信封校验失败，请刷新页面后重试'), { status: 400, code: 'SEAL_INVALID' }));
            }
          }
        } catch (err) {
          if (err?.code === 'SEAL_INVALID') return reject(err);
          /* 不是 JSON 或没有信封，按下面的普通路径走 */
        }
      }
      /*
       * 严格信封模式：/api 下带请求体的业务接口必须使用握手后的会话信封，
       * 明文请求直接拒绝（引导端点、SSE 流与离线同步通道例外）。
       */
      const strictPath = String(req.url || '').split('?')[0];
      if (sealStrict() && raw && !(strictPath.startsWith('/api/crypto/')
        || ['/api/chat-stream', '/api/tutor', '/api/offline-sync'].includes(strictPath))) {
        return reject(Object.assign(new Error('当前要求使用加密通道提交请求，请刷新页面后重试'), { status: 400, code: 'SEAL_REQUIRED' }));
      }
      try { resolve(JSON.parse(raw)); }
      catch { reject(Object.assign(new Error('请求体不是合法 JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

// 直连部署以连接对端地址为准；反向代理部署时显式设置 TRUST_PROXY=1 才信任 X-Forwarded-For，避免客户端伪造。
function clientIp(req) {
  const direct = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (TRUST_PROXY) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim().replace(/^::ffff:/, '');
    if (forwarded) return forwarded;
  }
  return direct;
}

function auditFilters(url) {
  const { since, until } = timeFilters(url);
  const result = url.searchParams.get('result');
  return {
    since, until, action: url.searchParams.get('action') || '',
    actor: (url.searchParams.get('actor') || '').trim(),
    ok: result === 'ok' ? true : result === 'fail' ? false : null,
  };
}

function timeFilters(url) {
  const { searchParams } = url;
  const time = name => {
    const value = searchParams.get(name);
    if (value === null || value === '') return undefined;
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 0) {
      throw Object.assign(new Error('时间筛选必须使用毫秒时间戳'), { status: 400 });
    }
    return number;
  };
  return { since: time('since'), until: time('until') };
}

function submissionFilters(url) {
  const { searchParams } = url;
  return {
    questionId: internalId((searchParams.get('questionId') || '').trim()),
    offset: searchParams.get('offset'),
    ...timeFilters(url),
  };
}

/**
 * 班级 → 成员 id 的映射。
 *
 * 作业和考试按班级布置时要动态展开成员，所以每次请求现取一份。
 * 班级数十几、成员几十，读一次 JSON 比缓存加失效判断便宜。
 */
async function classMemberMap() {
  try {
    const list = await listClasses();
    return new Map(list.map(c => [c.id, c.members || []]));
  } catch {
    return null;
  }
}

/**
 * 把「按班级」的 classIds 展开成名单，和显式 participants 取并集。
 *
 * 考试发布有两条路径（立即 start / validate-publish），
 * 两条都要做同一件事，所以抽出来共用。
 *
 * @param {string[]} [classIds]
 * @param {string[]} [participants]
 * @returns {Promise<{participants:string[], classIds:string[]}>}
 *         participants 为空数组表示「不指定」
 */
async function expandExamAudience(classIds = [], participants = []) {
  const ids = Array.isArray(participants) ? participants.map(String).filter(Boolean) : [];
  const cls = Array.isArray(classIds) ? classIds.map(String).filter(Boolean) : [];

  if (!cls.length) return { participants: ids, classIds: [] };

  const allUsers = await listUsers();
  const students = allUsers.filter(u => u.role === 'student');
  const fromClasses = await membersOfClasses(cls, students);

  if (!fromClasses.length) {
    throw Object.assign(new Error('选中的班级里没有学生'), { status: 400 });
  }

  return {
    participants: [...new Set([...ids, ...fromClasses])],
    classIds: cls,
  };
}

/** 角色名转中文：审计是给人看的，记 student/admin 还得再翻译一次。 */
function roleLabel(r) {
  return roleLabelOf(r);
}

/**
 * 记一条审计。
 *
 * 包一层是为了两件事：
 *   · 从 req 里取操作人，调用处不必每次写一遍
 *   · **不 await** —— 审计写盘是额外的 IO，没必要让用户的请求等它；
 *     失败也只打日志（见 audit.js 的说明），不影响业务结果
 */
function audit(req, action, target = '', detail = '', ok = true) {
  auditRecord({
    actor: {
      id: req.user?.id || '',
      name: req.user?.nickname || req.user?.username || '',
    },
    action,
    target,
    detail,
    ok,
    ip: clientIp(req),
  }).catch(() => null);
}

function pickCode(body) {
  const code = typeof body?.code === 'string' ? body.code : '';
  if (!code.trim()) throw Object.assign(new Error('代码为空'), { status: 400 });
  if (code.length > CODE_LIMIT) throw Object.assign(new Error('代码超过 ' + Math.round(CODE_LIMIT / 1024) + ' KiB'), { status: 413 });
  return code;
}

/* ---------------- API ---------------- */

let apiRouter = null;
async function handleApi(req, res, url) {
  if (!apiRouter) {
    apiRouter = createApiRouter({
      HOST,
      JUDGE_COOLDOWN_MS,
      LIMITS,
      ROOT,
      SERVER_STARTED_AT,
      abort,
      addSubmission,
      addViolation,
      applyGeoEnforcement,
      activeExamFor,
      clearExamPresence,
      clearExamScreen,
      getScreen,
      putScreen,
      recordPresence,
      applyExamRejudge,
      assigneesOf,
      audit,
      auditActions,
      auditFilters,
      auditLabel,
      auditList,
      auditVerify,
      availableLanguages,
      beginDrain,
      beginSwap,
      broadcastQuotaChange,
      buildClassAnalytics,
      buildLeaderboard,
      buildMockPaper,
      buildPaper,
      buildQuestionEdit,
      buildRetryPaper,
      buildSnapshot,
      buildSummary,
      changeMembers,
      changePassword,
      checkIntegrity,
      classMemberMap,
      classesOfUser,
      clearSessionCookie,
      clientIp,
      comparison,
      countUsers,
      createAssignment,
      createClass,
      createHash,
      decorate,
      deletePaper,
      deleteSubmission,
      detectPython,
      dropSession,
      embedWatermark,
      endExam,
      ensureClassesWithMembers,
      establishSession,
      examConduct,
      expandExamAudience,
      exportSubmissions,
      exportSubmissionsSealed,
      findQuestion,
      findSimilar,
      findUserById,
      fingerprint,
      finishForUser,
      finishReload,
      getActiveExam,
      getAssignment,
      getClass,
      getExamDetail,
      getJudgeJob,
      getMode,
      getNote,
      getNotifyPref,
      getSolution,
      getSubmission,
      getUserSettings,
      heatmapForUser,
      historyForUser,
      https,
      importQuestions,
      inFlight,
      inspectWatermark,
      internalId,
      isExamActiveFor,
      isOverdue,
      isolationInfo,
      judge,
      judgeCooldown,
      judgeLimits,
      judgeProgress,
      kickSession,
      lastRecovery,
      limitSummary,
      listAssignments,
      listClasses,
      listExams,
      listFavorites,
      listMistakes,
      listNotes,
      listPapers,
      listReviews,
      listSessions,
      listSubmissions,
      countSubmissions,
      listUsers,
      loadDrafts,
      loadQuestions,
      login,
      markReminded,
      markSubmitted,
      marksForUser,
      networkCors,
      normalizeLanguage,
      notesFormat,
      packCode,
      parseRoster,
      path,
      percentileOf,
      pickCode,
      planExamRejudge,
      prepare,
      prepareExamQuestions,
      progressOf,
      progressOfUser,
      pruneCooldown,
      pruneMember,
      publicKeyPem,
      publishValidatedQuestions,
      pwaNetworkInfo,
      questionCode,
      questionStats,
      questionsForExam,
      queueJudge,
      readBody,
      readJudgeStatus,
      readSubmissions,
      recordAnswer,
      recordAssignmentAnswer,
      recordPerf,
      recoveryPhase,
      register,
      removeAssignment,
      removeClass,
      removeExam,
      removeUser,
      replaceQuestion,
      requestedLanguages,
      resetPassword,
      resolveWatermark,
      resourceHistory,
      restoreSnapshotOnline,
      resultForUser,
      resultsForExam,
      reviewConduct,
      reviewReasons,
      revokeSession,
      roleLabel,
      rosterCsv,
      rosterTemplate,
      runMaintenanceJudge,
      runPython,
      saveDraft,
      saveNote,
      saveNotifyPref,
      savePaper,
      saveQuestion,
      saveReviewReason,
      saveSolution,
      saveUserSettings,
      sendCsv,
      sendDownload,
      sendJson,
      sendText,
      server,
      setKnownStudents,
      setPolicy,
      setRole,
      settleAssignment,
      settlementOf,
      signSubmission,
      sourceMatches,
      startExam,
      startJudgeJob,
      stat,
      statfs,
      stats,
      submissionFilters,
      submissionsFormat,
      summarizeVerdict,
      toCsv,
      toggleFavorite,
      traceList,
      traceView,
      traceViewers,
      updateAssignment,
      updateClass,
      updateExam,
      updateManifest,
      updateNickname,
      validateQuestions,
      verifyCode,
      verifySnapshot,
      visibleTo,
    });
  }
  return apiRouter(req, res, url);
}

/* ---------------- 静态文件 ---------------- */

// 静态资源 gzip 缓存：键包含文件大小与修改时间，文件变更后自动失效。
const compressedAssets = new Map();

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';

  // 浏览器、部分代理与爬虫会无条件请求 /favicon.ico，而本页用的是 SVG 图标。
  // 这里给一条重定向兜底，避免日志里持续出现 404。用相对地址，挂到子路径下也不会跑偏。
  if (rel === '/favicon.ico') {
    res.writeHead(302, { Location: 'favicon.svg', 'Cache-Control': 'public, max-age=86400' });
    return res.end();
  }

  const target = path.resolve(PUBLIC_DIR, '.' + rel);
  const relative = path.relative(PUBLIC_DIR, target);
  if (path.isAbsolute(relative) || relative.split(path.sep)[0] === '..') {
    return sendText(res, 403, 'Forbidden');
  }

  const staticPath = relative.split(path.sep).join('/').toLowerCase();
  if (staticPath === 'data/questions.json') {
    return handleApi(req, res, new URL('/api/questions', 'http://localhost'));
  }
  if (staticPath.startsWith('data/')) {
    if (staticPath !== 'data/topics.json') return sendText(res, 404, 'Not Found');
    if (!req.user) return sendText(res, 401, '请先登录');
  }

  try {
    const [root, file] = await Promise.all([realpath(PUBLIC_DIR), realpath(target)]);
    const canonical = path.relative(root, file);
    if (canonical !== relative) return sendText(res, 403, 'Forbidden');
    const info = await stat(file);
    if (!info.isFile()) return sendText(res, 403, 'Forbidden');
    let data = await readFile(file);

    const ext = path.extname(target).toLowerCase();
    if (ext === '.html') {
      let html = data.toString('utf8');
      const refs = [...new Set(
        [...html.matchAll(/(?:src|href)="((?:js|css)\/[^"?]+)"/g)].map(m => m[1])
      )];
      for (const rel of refs) {
        try {
          const assetStat = await stat(path.join(PUBLIC_DIR, rel));
          const v = Math.floor(assetStat.mtimeMs).toString(36);
          html = html.split(`"${rel}"`).join(`"${rel}?v=${v}"`);
        } catch { /* 引用不存在就保持原样 */ }
      }
      // 把非敏感的运行时参数注入页面，前端 public/js/config.js 优先读取它。
      // 替换 `<` 防止配置内容里出现 `</script>` 提前结束脚本块。
      const runtimeConfig = JSON.stringify(clientConfig()).replace(/</g, '\\u003c');
      html = html.replace('</head>', `<script>globalThis.__CODEJUDGE_CONFIG__=${runtimeConfig};</script>\n</head>`);
      data = Buffer.from(html, 'utf8');
    }
    // 静态资源缓存策略：
    //   - 带内容指纹（?v=）的页面脚本/样式与固定版本的本地大资源（Pyodide 等）可长期强缓存；
    //   - 其余 HTML / JS / CSS / JSON 仍为 no-cache + ETag 协商（内容未变 304）。
    // 文本类资源同时支持 gzip（压缩结果按 路径+大小+修改时间 缓存），显著降低手机端首屏耗时。
    const immutableAsset = rel.startsWith('/vendor/pyodide/')
      || (['.js', '.css'].includes(ext) && url.searchParams.has('v'));
    const cacheControl = immutableAsset
      ? 'public, max-age=31536000, immutable'
      : ['.html', '.js', '.css', '.json', '.webmanifest'].includes(ext) ? 'no-cache' : 'public, max-age=86400';
    const etag = ext === '.html'
      ? '"' + createHash('sha1').update(data).digest('hex').slice(0, 16) + '"'
      : `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { 'ETag': etag, 'Cache-Control': cacheControl, 'Vary': 'Accept-Encoding' });
      res.end();
      return;
    }
    const gzKey = `${target}|${info.size}|${Math.floor(info.mtimeMs)}|${ext === '.html' ? etag : ''}`;
    const compressible = ['.html', '.js', '.css', '.json', '.webmanifest', '.svg', '.txt', '.map', '.wasm'].includes(ext);
    let compressed = null;
    if (compressible && data.length >= RUNTIME.staticGzipMinBytes && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))) {
      if (compressedAssets.has(gzKey)) compressed = compressedAssets.get(gzKey);
      else {
        const gz = gzipSync(data, { level: RUNTIME.staticGzipLevel });
        compressed = gz.length * 10 < data.length * 9 ? gz : null;
        if (compressedAssets.size >= RUNTIME.staticCacheEntries) compressedAssets.clear();
        compressedAssets.set(gzKey, compressed);
      }
    }
    const body = compressed || data;
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': cacheControl,
      'ETag': etag,
      'Vary': 'Accept-Encoding',
    };
    if (compressed) headers['Content-Encoding'] = 'gzip';
    res.writeHead(200, headers);
    res.end(body);
  } catch {
    sendText(res, 404, 'Not Found');
  }
}

/* ---------------- 启动 ---------------- */

async function onRequest(req, res) {
  /*
   * 把 req 挂到 res 上。
   *
   * sendJson 需要知道「这个请求有没有握手会话」才能决定要不要加密响应，
   * 但它现有签名只有 (res, status, payload) —— 一百多处调用点不可能每个都改。
   * 每个请求一个 res 对象，挂在这儿不会串。
   */
  res.__sealReq = req;
  /* 统一安全响应头：静态页、API 与错误响应都会带上（含 CSP / HSTS / 防嗅探）。 */
  applySecurityHeaders(req, res, { https: HTTPS });

  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    url = new URL('/', 'http://localhost');
  }

  /* 全局限流：按 IP + 接口分组（握手 / 登录 / 普通 API），超限返回 429。 */
  if (url.pathname.startsWith('/api/')) {
    const rl = checkRateLimit(clientIp(req), url.pathname);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(rl.retryAfterMs / 1000))));
      sendJson(res, 429, {
        error: '请求过于频繁，请稍后再试',
        code: 'RATE_LIMITED',
        retryAfterMs: rl.retryAfterMs,
      });
      return;
    }
  }

  /*
   * 手机客户端下载页与安装包分发（/dl、/dl/client.apk、/dl/client.hap）。
   * 正常由独立的局域网 HTTP 服务（默认 8080）提供；这里同时挂在主服务上，
   * 便于本机测试与已信任 HTTPS 的浏览器直接访问。
   */
  if (url.pathname === '/dl' || url.pathname.startsWith('/dl/')) {
    try {
      if (!clientDownloadHandler) clientDownloadHandler = createDownloadHandler({ root: ROOT });
      await clientDownloadHandler(req, res);
    } catch (error) {
      if (!res.headersSent) sendText(res, 500, '客户端下载页暂时不可用');
    }
    return;
  }

  /*
   * IP 封禁拦截：短时间内大量登录失败或批量注册的网络会被安全中心临时封禁。
   * 静态资源仍可访问（用户能看到登录页与提示），健康检查与局域网发现接口不受影响。
   */
  if (url.pathname.startsWith('/api/') && url.pathname !== '/api/health' && url.pathname !== '/api/pwa-network') {
    try {
      const blocked = await checkIpBlock(clientIp(req));
      if (blocked.blocked) {
        const minutes = Math.max(1, Math.ceil(blocked.retryAfterMs / 60000));
        sendJson(res, 429, {
          error: `当前网络因异常行为已被临时限制，请 ${minutes} 分钟后重试`,
          code: 'IP_BLOCKED',
          retryAfterMs: blocked.retryAfterMs,
        });
        return;
      }
    } catch { /* 安全检查异常不阻断正常请求 */ }
  }

  /*
   * 在线恢复期间的写闸门。
   *
   * 恢复要把 data/ 下的文件整体替换掉。替换本身是原子的（rename），
   * 读请求不受影响；但**正在写的请求会丢** —— 它读到旧文件、算完再写回，
   * 落到了已经被顶替掉的位置。
   *
   * 所以恢复期间拒绝新的写请求（503，几秒后重试即可），
   * 并统计进行中的写，让恢复流程等它们做完再动文件。
   *
   * 恢复端点自己必须排除在外：它会 `beginDrain()` 等「进行中的写归零」，
   * 把自己也算进去的话永远等不到。
   */
  const mutating = req.method !== 'GET' && req.method !== 'HEAD';
  const isRestoreApply = url.pathname === '/api/admin/restore/apply';

  if (mutating && !isRestoreApply && writeBlocked()) {
    if (!res.headersSent) {
      sendJson(res, 503, { error: '正在恢复数据，请几秒后重试', retryAfterMs: 3000 });
    }
    return;
  }

  /* 严格信封豁免：引导端点、SSE 流式响应（不属于 JSON 信封语义）与离线同步批量通道 */
  const sealStrictExempt = pathname => pathname.startsWith('/api/crypto/')
    || ['/api/chat-stream', '/api/tutor', '/api/offline-sync'].includes(pathname);

  /*
   * 严格信封模式：带请求体的 /api 写请求必须在入口就携带握手会话标识
   * （由 parseBody 再做逐请求的 AAD/nonce/时间戳校验）。
   * 放在路由之前，避免像登出这类不读请求体的接口绕过检查直接执行。
   */
  const hasRequestBody = Number(req.headers['content-length'] || 0) > 0 || !!req.headers['transfer-encoding'];
  if (sealStrict() && mutating && hasRequestBody && url.pathname.startsWith('/api/')
    && !sealStrictExempt(url.pathname) && !req.headers['x-seal-id']) {
    sendJson(res, 400, { error: '当前要求使用加密通道提交请求，请刷新页面后重试', code: 'SEAL_REQUIRED' });
    return;
  }

  if (mutating && !isRestoreApply) {
    writeStarted();

    /*
     * finish 与 close 都要监听，但只能减一次。
     *
     * 正常结束触发 finish；客户端中途断开只触发 close。
     * 两个都挂上能覆盖两种情形，但一次请求也可能两个都触发 ——
     * 减两次会让计数提前归零，恢复流程就会在还有写在跑的时候动手。
     */
    let counted = false;
    const done = () => {
      if (counted) return;
      counted = true;
      writeFinished();
    };
    res.on('finish', done);
    res.on('close', done);
  }

  try {
    // 校验签名和服务端保存的会话记录。
    // 只认 Authorization 头，**不再读 Cookie**：Cookie 是整个浏览器共享的，
    // 一旦参与认证，新开的标签页就会自动继承上一个标签页的身份，
    // 「一个标签页登管理员、另一个登学生」这种用法就做不到了。
    const bearer = tokenFromHeader(req.headers.authorization);
    const session = await verifyToken(bearer);
    req.user = session?.user;
    req.sessionId = session?.sessionId;

    /*
     * 会话漂移检测：令牌被复制到其他网络/设备使用时，首次记录告警，
     * 短时间内再次跨网络或设备指纹突变则强制下线（401 并提示原因）。
     */
    if (session?.user && session.session) {
      try {
        const drift = await checkSession({
          userId: session.user.id,
          session: session.session,
          ip: clientIp(req),
          ua: String(req.headers['user-agent'] || ''),
        });
        if (drift.revoke) {
          await revokeSession(session.user.id, session.sessionId);
          req.user = null;
          req.sessionId = '';
          if (url.pathname.startsWith('/api/')) {
            sendJson(res, 401, { error: drift.message || '检测到异常登录环境，请重新登录', code: 'SESSION_IP_CHANGED', needLogin: true });
            return;
          }
        }
      } catch { /* 会话安全检查失败不阻断正常请求 */ }
    }

    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else if (req.method === 'GET' || req.method === 'HEAD') {
      await serveStatic(req, res, url);
    } else {
      sendText(res, 405, 'Method Not Allowed');
    }
  } catch (err) {
    if (res.destroyed) return;
    const status = err.status || 500;
    if (status >= 500) console.error('[error]', redactText(String(err.stack || err.message || err)));
    if (!res.headersSent) {
      sendJson(res, status, {
        error: status === 500 ? '服务器内部错误' : err.message,
        ...(['PASSWORD_RESET_REQUIRED', 'JUDGE_QUEUE_TIMEOUT', 'ADMIN_CONFIRM_REQUIRED', 'ADMIN_CONFIRM_INVALID', 'ADMIN_CONFIRM_LOCKED', 'ADMIN_FORBIDDEN', 'CONFLICT', 'SEAL_REQUIRED', 'SEAL_INVALID', 'RATE_LIMITED'].includes(err.code)
          ? { code: err.code } : {}),
        ...(err.retryAfterMs ? { retryAfterMs: err.retryAfterMs } : {}),
        ...(err.danger ? { danger: err.danger } : {}),
      });
    } else res.end();
  }
}

/* ---------------- HTTP / HTTPS ---------------- */

// 默认开启 HTTPS。要退回明文：HTTPS=0。
const USE_HTTPS = HTTPS;

/** net.json 的落盘目录。与 store.js 一致：测试时用独立目录，不污染真实数据。 */
const DATA_DIR_FOR_NET = DATA_DIR;
const CERT_DIR=path.join(DATA_DIR_FOR_NET,'certs');
const pwaIdentity=await networkIdentity(DATA_DIR_FOR_NET);
let discovery=null,localDns=null,networkUpdateTimer=null,networkMonitor=null,certUpdate=false,networkRefreshPending=false,localDnsVerified=false;

let server = null;
let clientDownload = null, clientDownloadPort = 0, clientDownloadHandler = null;
let certInfo = null;
// 当前这次启动实际需要的入口地址。证书里还会保留历史地址，
// 但横幅只列当前这些，否则看到一堆已经不通的旧 IP 会以为证书还在乱变。
let certHosts = [];

/* 静态存储密钥（加密磁盘上的源码与派生签名/备份密钥）。严格模式下失败即拒绝启动。 */
const vaultState = await initVault().catch(err => {
  console.error('  [加密] 存储密钥初始化失败（拒绝降级为明文）：' + err.message);
  process.exit(1);
});
if (!vaultState?.ready) {
  console.error('  [加密] 存储密钥不可用，当前为明文降级运行（PYEXAM_VAULT_STRICT=0 显式开启）');
}

/*
 * 信封加密的密钥对。
 *
 * 必须在开始服务之前就绪 —— 第一个握手请求可能紧跟在 listen 之后，
 * 那时还没有密钥对的话客户端会拿到空公钥。
 * 同时必须在 vault 之后初始化：RSA 私钥用 vault 密钥包裹后落盘。
 */
await initSeal().catch(err => {
  console.error('  [加密] 信封密钥对初始化失败，拒绝以不安全的明文模式启动：' + err.message);
  process.exit(1);
});

/* 历史明文数据加密迁移：必须在任何业务存储（SQLite / JSON 缓存）打开之前执行 */
try {
  const migration = await migratePlaintextAtRest();
  const changed = Object.entries(migration).filter(([, n]) => n > 0);
  if (changed.length) {
    console.log('  [加密] 历史明文迁移完成：' + changed.map(([k, n]) => `${k} ${n}`).join('，'));
  }
  const failed = Object.entries(migration).filter(([, n]) => n < 0);
  if (failed.length) console.error('  [加密] 历史明文迁移存在失败项：' + failed.map(([k]) => k).join('，'));
} catch (err) {
  console.error('  [加密] 历史明文迁移失败：' + err.message);
}

let submissionsFormat, notesFormat;
try {
  submissionsFormat = await initializeSubmissionStorage();
} catch (error) {
  console.error('提交存储初始化失败：', error.message);
  process.exit(1);
}

// 预热 Python，避免首条提交撞上解释器冷启动而误判超时；预热失败不阻塞启动。
try {
  await warmPython();
} catch { /* 目录不可写、解释器异常等由判题时的错误提示处理 */ }

if (USE_HTTPS) {
  // SAN 里要写全所有入口，否则用局域网 IP 打开时浏览器会报"名称不匹配"
  const hosts = ['localhost', '127.0.0.1', ...(IS_LAN ? [pwaIdentity.hostname,pwaIdentity.alias,...lanAddresses().map(a => a.address)] : [])];
  certHosts = hosts;
  certInfo = await ensureCertificate(CERT_DIR, hosts);
  if (!certInfo) {
    console.error('');
    console.error('  HTTPS 启动失败：无法生成证书。');
    console.error('  Windows 需要 PowerShell 可用；其它平台需要 openssl。');
    console.error('  仅在本机调试时可用 start.bat local http。');
    console.error('');
    process.exit(1);
  }
  server = https.createServer({
    pfx: certInfo.pfx,
    passphrase: PFX_PASSPHRASE,
    /* TLS 参数显式加固：最低 1.2、仅 AEAD 套件、优先服务端顺序、限制曲线。 */
    minVersion: TLS.minVersion,
    maxVersion: TLS.maxVersion,
    ciphers: TLS.ciphers,
    honorCipherOrder: true,
    ecdhCurve: 'X25519:P-256:P-384',
  }, onRequest);
} else {
  server = http.createServer(onRequest);
}

/*
 * WebSocket：作业提醒的推送通道。
 *
 * `upgrade` 事件只对 `/ws` 生效，其它路径直接断开 ——
 * 不判路径的话，任何 upgrade 请求都会被当成 WebSocket，
 * 而其中可能夹着别的协议探测。
 */
server.on('upgrade', (req, socket) => {
  let pathname = '';
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch { /* 解析失败按未知路径处理 */ }

  if (pathname !== '/ws') {
    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }

  handleUpgrade(req, socket, async token => (await verifyToken(token))?.user).catch(() => {
    try { socket.destroy(); } catch { /* 忽略 */ }
  });
});

try {
  notesFormat=await initializeNotesStorage();
} catch(error) {
  console.error('笔记存储初始化失败：',error.message);
  process.exit(1);
}

/*
 * 题库完整性校验。
 *
 * 必须等 initVault 之后跑 —— 校验要用到它派生的签名密钥。
 * 结果只是告警，不阻断启动：可能是部署方手动改了题库（合法），
 * 该不该停下来交给管理员判断，而不是让平台直接起不来。
 */
try {
  const integrity = await checkIntegrity();
  if (!integrity.ok && !integrity.initialized) {
    const bad = integrity.files.filter(f => f.status !== 'ok');
    console.error('  [完整性] 检测到数据文件被改动（不是通过平台操作）：');
    for (const f of bad) {
      console.error(`    - ${f.name}: ${f.status}`);
    }
    if (!integrity.sigValid) {
      console.error('    - manifest 签名无效（清单本身可能被改过）');
    }
    console.error('  [完整性] 若确认是本人改动，用后台「重新签名」或重启前处理。');
  }
} catch (err) {
  console.error('  [完整性] 校验失败：' + err.message);
}

/*
 * 老用户补签名密钥。
 *
 * 必须在 ensureBuiltinAdmin 之前跑：内置管理员如果第一次创建，
 * 也会在这里被补上（虽然它创建时已经带了），顺序上先补齐存量、
 * 再确保内置账号存在，两条路径不打架。
 */
await ensureUserKeys().catch(err => {
  console.error('  [签名] 用户密钥回填失败：' + err.message);
});

const builtinAdmin = await ensureBuiltinAdmin().catch(() => null);

/*
 * 给老用户补昵称。
 *
 * 启动时跑一次：把没有 nickname 的记录填成用户名，
 * 对应需求里「已有用户的昵称先统一与用户名一致」。
 *
 * 幂等 —— 已经补过的不会重复计数；失败也不阻塞启动，
 * 因为 publicUser 里有回退逻辑，界面不会出现空白昵称。
 */
const nickJob = await backfillNicknames().catch(() => ({ filled: 0, deduped: 0 }));
if (nickJob.filled > 0) {
  console.log(`  [账号] 已为 ${nickJob.filled} 个老用户补上昵称（= 用户名）`);
}
if (nickJob.deduped > 0) {
  console.log(`  [账号] 消解了 ${nickJob.deduped} 个重复昵称（后者加了序号）`);
}

/**
 * 把「该用哪个地址访问」写成 data/net.json，供启动脚本读取。
 *
 * 为什么要有这个文件：证书 SAN、启动横幅、start.bat / start.ps1 各自算过一遍
 * 「哪些地址算局域网入口」，规则一漂移就会出现「脚本打开了一个不在证书里的地址」，
 * 浏览器报名称不匹配 —— 看起来像证书坏了，其实是两边判断不一致。
 * 现在服务端算一次，脚本只读结果，只有一个真相来源。
 */
function entryUrl(scheme,host){return `${scheme}://${host}${(scheme==='https'&&PORT===443)||(scheme==='http'&&PORT===80)?'':':'+PORT}/`;}
function pwaNetworkInfo(){
  const scheme=USE_HTTPS?'https':'http';
  const addresses=IS_LAN?lanAddresses().map(row=>row.address):[];
  return {id:pwaIdentity.id,hostname:IS_LAN?pwaIdentity.hostname:'localhost',mode:IS_LAN?'lan':'local',scheme,port:PORT,
    stableUrl:entryUrl(scheme,IS_LAN?pwaIdentity.hostname:'localhost'),addresses,downloadPort:clientDownloadPort,
    dnsAvailable:!!localDns?.available,dnsServers:localDns?.available?addresses.filter(address=>localDns.addresses.includes(address)):[],discovery:IS_LAN&&(discovery?.available||localDnsVerified||!!localDns?.available)};
}
function networkCors(origin){
  if(!origin)return {};
  try{const source=new URL(origin);const host=source.hostname;
    if(!['http:','https:'].includes(source.protocol)||![PORT,4567].includes(Number(source.port||(source.protocol==='https:'?443:80))))return null;
    if(!((isIP(host)===4&&/^10\.|^192\.168\.|^172\.(1[6-9]|2[0-9]|3[01])\.|^127\./.test(host))||host==='localhost'||host===pwaIdentity.hostname||host.endsWith('.local')))return null;
    return {'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Private-Network':'true','Vary':'Origin'};
  }catch{return null;}
}
async function verifyFixedName(){
  if(!IS_LAN||process.env.PYEXAM_TEST_MODE==='1')return false;
  try{const rows=await Promise.race([lookup(pwaIdentity.hostname,{all:true}),new Promise(resolve=>{const timer=setTimeout(()=>resolve([]),RUNTIME.dnsProbeTimeoutMs);timer.unref();})]);
    const addresses=new Set(lanAddresses().map(row=>row.address));return rows.some(row=>addresses.has(row.address));
  }catch{return false;}
}
async function refreshNetwork(){
  if(certUpdate){networkRefreshPending=true;return;}certUpdate=true;
  try{
    if(USE_HTTPS&&IS_LAN){const wanted=['localhost','127.0.0.1',pwaIdentity.hostname,pwaIdentity.alias,...lanAddresses().map(row=>row.address)];
      if(wanted.some(host=>!certInfo.hosts.includes(host))){const next=await ensureCertificate(CERT_DIR,wanted);if(next){server.setSecureContext({pfx:next.pfx,passphrase:PFX_PASSPHRASE});certInfo=next;}}
      certHosts=wanted.filter(host=>certInfo.hosts.includes(host));
    }
    localDnsVerified=await verifyFixedName();await writeNetInfo();
  }catch(error){console.warn('[PWA] 网络地址更新失败，稍后重试：'+error.message);}finally{certUpdate=false;if(networkRefreshPending){networkRefreshPending=false;void refreshNetwork();}}
}
async function writeNetInfo() {
  const scheme = USE_HTTPS ? 'https' : 'http';
  const ips = lanAddresses().map(a => a.address);
  // 服务端选定的入口：局域网模式下用第一个物理网卡，否则回环
  const primary = (IS_LAN && ips[0]) ? ips[0] : '127.0.0.1';

  const info = {
    scheme,
    port: PORT,
    mode: IS_LAN ? 'lan' : 'local',
    primary,
    hosts: certHosts,
    openUrl:entryUrl(scheme,IS_LAN&&(process.env.PYEXAM_LOCAL_DNS==='1'||localDnsVerified)?pwaIdentity.hostname:primary),
    fixedNameVerified:localDnsVerified,
    dnsAvailable:!!localDns?.available,
    stableUrl:pwaNetworkInfo().stableUrl,
    identity:pwaIdentity.id,
    downloadPort:clientDownloadPort,
    updatedAt: Date.now(),
  };

  try {
    await mkdir(DATA_DIR_FOR_NET, { recursive: true });
    await writeFile(path.join(DATA_DIR_FOR_NET, 'net.json'), JSON.stringify(info, null, 2), 'utf8');
  } catch { /* 只读环境忽略：脚本会退回自己的探测逻辑 */ }
  return info;
}

server.once('error', error => {
  const hint = error.code === 'EADDRINUSE' ? '端口已被占用，请更换端口。' : error.message;
  console.error('  [失败]  无法监听 ' + HOST + ':' + PORT + '，' + hint);
  process.exit(1);
});

server.listen(PORT, HOST, async () => {
  if(process.env.PYEXAM_TEST_MODE!=='1' && process.env.PYEXAM_AI_WARMUP!=='0'
    && (process.env.PYEXAM_AI_WARMUP === '1' ||
        existsSync(new URL('../tools/local-ai/retrieval.mjs', import.meta.url)) ||
        existsSync(new URL('../tools/local-ai/advanced.gguf', import.meta.url)))){
    console.log('  AI  ·  正在后台分批预热本地模型');
    import('./ai-engine.js').then(m=>m.warmAI()).catch(e=>console.warn('[AI]',e.message));
  }
  /*
   * 作业提醒的定时扫描。
   *
   * 服务端先起一轮（把停机期间积压的补上），之后每分钟一轮。
   * 推送走 WebSocket；不在线的人等下次打开页面，由前端那套补发 ——
   * 两套共用同一份服务端标记（data/reminders.json），不会重复。
   */
  /* 自动备份：启动 1 分钟后首次检查（已有新备份则跳过），之后按配置间隔轮询 */
  startAutoBackup();

  /* 考试定时任务：到点自动发布 / 收卷，并把结果写入任务历史与事件中心 */
  startScheduler({ startExam, endExam, expandExamAudience, recordEvent: recordAdminEvent });

  /* 数据留存清理：审计 / 管理事件 / AI 会话按留存天数定时裁剪 */
  startRetentionLoop();

  startReminderLoop({
    /*
     * 这里必须传真实的 `students` 和 `classMembers`。
     *
     * 原来写的是 `students: []` —— 于是「布置给全体」的作业展开后是空名单，
     * 一条提醒都发不出去。而且 `assigneesOf` 收到空 students 时会走
     * 「全体」那条分支，返回的也是空数组，等于静默失败。
     */
    listAssignments: async () => {
      const students = (await listUsers()).filter(u => u.role === 'student');
      return listAssignments({
        userId: '', role: 'admin', students, classMembers: await classMemberMap(),
      });
    },
    listStudents: async () => (await listUsers()).filter(u => u.role === 'student'),
    classMembers: classMemberMap,
    push: pushToUser,
  });

  if(IS_LAN){
    if(process.env.PYEXAM_LOCAL_DNS==='1'&&process.env.PYEXAM_TEST_MODE!=='1'){localDns=startLocalDns(pwaIdentity.hostname,lanAddresses);await localDns.ready;}
    discovery=startDiscovery(pwaIdentity.alias,lanAddresses,{enabled:process.env.PYEXAM_TEST_MODE!=='1',onChange:()=>{clearTimeout(networkUpdateTimer);networkUpdateTimer=setTimeout(refreshNetwork,RUNTIME.networkRefreshDebounceMs);networkUpdateTimer.unref();}});
    await discovery.ready;localDnsVerified=await verifyFixedName();
    let lastAddresses=lanAddresses().map(row=>row.address).sort().join(','),lastRetry=Date.now();
    networkMonitor=setInterval(()=>{const current=lanAddresses().map(row=>row.address).sort().join(',');if(current!==lastAddresses||!localDnsVerified&&Date.now()-lastRetry>=RUNTIME.networkRetryMs){lastAddresses=current;lastRetry=Date.now();void refreshNetwork();}},RUNTIME.networkMonitorMs);networkMonitor.unref();
  }
  if (process.env.PYEXAM_TEST_MODE !== '1') {
    try {
      clientDownload = await startDownloadServer({ root: ROOT, port: resolveDownloadPort(), host: IS_LAN ? '0.0.0.0' : '127.0.0.1' });
      clientDownloadPort = clientDownload.port;
    } catch (error) {
      console.warn('  [提示] 手机客户端下载服务未启动：' + error.message);
    }
  }
  const netInfo = await writeNetInfo();
  if (process.platform === 'win32') {
    try { registerInstance(netInfo, shutdown); }
    catch (error) { console.warn('  无法登记实例，请使用 Ctrl+C 停止。', error.message); }
  }
  const py = await detectPython();
  const count = (await loadQuestions()).length;
  const bar = '  ' + '─'.repeat(56);
  const line = (label, value) => console.log('  ' + label + '  ' + value);
  const scheme = USE_HTTPS ? 'https' : 'http';

  console.log('');
  console.log('  机考训练 IDE  ·  ' + (IS_LAN ? '局域网模式' : '本机模式')
    + (USE_HTTPS ? '  ·  HTTPS' : ''));
  console.log(bar);
  line('本机', scheme + '://127.0.0.1:' + PORT + '/');

  if (IS_LAN) {
    line('PWA 固定入口',pwaNetworkInfo().stableUrl+(localDnsVerified?' · 域名已解析':' · 需要配置本地 DNS'));
    if(localDns?.available)line('本地 DNS',pwaNetworkInfo().dnsServers.join(' / ')+' · UDP/TCP 53');
    if(discovery?.available)line('备用入口',entryUrl(scheme,pwaIdentity.alias));
    const addrs = lanAddresses();
    if (addrs.length) {
      addrs.forEach((a, i) => {
        line(i === 0 ? '局域网' : '', scheme + '://' + a.address + ':' + PORT + '/   ' + a.name);
      });
    } else {
      line('局域网', '未找到可用的 IPv4 地址（检查网络连接）');
    }
    if (clientDownload && addrs.length) {
      line('客户端下载', 'http://' + addrs[0].address + ':' + clientDownloadPort + '/dl   手机扫码 / 浏览器打开');
    }
  }

  line('监听', HOST + ':' + PORT + (IS_LAN ? '  ·  同网段设备均可访问' : '  ·  仅本机'));
  // 三种语言分别报状态：只显示 Python 会让人以为只能用 Python
  const langs = await availableLanguages();
  for (const lang of langs) {
    line(lang.name.padEnd(6),
      lang.ready ? lang.version : (lang.hint || '不可用'));
  }

  /*
   * 判题隔离方式必须显式报出来。
   * 「用的是容器还是直接跑」这件事直接决定能不能放到公网，
   * 不能靠读代码才知道。
   */
  const dk = await detectDocker();
  const iso = await isolationInfo();
  if (dk.available) {
    const missing = Object.entries(dk.images || {})
      .filter(([, v]) => !v.present)
      .map(([k]) => k);
    line('隔离', 'Docker 容器（--network=none --read-only --memory --pids-limit）');
    if (missing.length) {
      line('', '缺镜像：' + missing.map(k => dk.images[k].image).join(', ')
        + '（执行 docker pull 拉取）');
    }
  } else if (iso.kind === 'jobrunner') {
    line('隔离', 'Windows 作业对象 —— ' + dk.reason);
    line('', 'C/C++ 限制内存与进程数；Python 使用进程内沙箱');
  } else {
    line('隔离', '进程内沙箱 —— ' + dk.reason);
    line('', 'C/C++ 服务端执行已停用，练习可使用浏览器编译');
  }

  line('题库', count + ' 题');
  line('提交存储', submissionsFormat);
  if (USE_HTTPS) {
    line('证书', (certInfo.caCreated ? '已新建 CA' : 'CA 沿用')
      + (certInfo.serverCreated ? ' / 服务器证书已重签' : ' / 服务器证书沿用'));
  }
  line('账号', builtinAdmin
    ? '已创建管理员 ' + builtinAdmin.user.username
    : '管理员账号已存在');
  console.log(bar);

  // 密码只在这里出现一次。写进日志文件就等于留了一份明文口令。
  if (builtinAdmin && builtinAdmin.password) {
    console.log('');
    console.log('  ┌─ 初始管理员密码（只显示这一次，请立刻记下）');
    console.log('  │  用户名  ' + builtinAdmin.user.username);
    console.log('  │  密码    ' + builtinAdmin.password);
    console.log('  └──────────────────────────────────────────────');
    console.log('  下次启动不再显示。也可用环境变量预先指定：');
    console.log('    set ADMIN_USER=admin && set ADMIN_PASSWORD=你的强密码');
  }

  if (USE_HTTPS) {
    console.log('');
    console.log('  HTTPS 说明：');
    console.log('    · 装一次 CA 证书即可长期生效，之后服务器证书重签不影响信任。');
    if (certInfo.caCerPath) {
      console.log('    · 安装方式：双击下面这个文件 → 安装证书 → 受信任的根证书颁发机构');
      console.log('      ' + certInfo.caCerPath);
    }
    console.log('    · 当前入口：' + (certHosts.length ? certHosts.join(', ') : '(仅本机)'));
    console.log('    · 证书里还保留着以前用过的地址，换网回来不必重装');
  }

  if (IS_LAN) {
    console.log('');
    console.log('  局域网设备可访问服务，提交代码需要登录。');

    // 隔离方式不同，风险提示也不同 —— 不能一律说「没有容器隔离」
    if (dk.available) {
      console.log('        容器内判题禁用网络，根文件系统只读，');
      console.log('        内存与进程数有硬上限。仍建议只在可信网络内使用。');
    } else if (iso.kind === 'jobrunner') {
      console.log('        C/C++ 使用 Windows 作业对象限制内存与进程数，');
      console.log('        Python 使用进程内沙箱。仍建议只在可信网络内使用。');
    } else {
      console.log('        Python 使用进程内沙箱，C/C++ 服务端执行已停用。');
    }

    // start.bat 的默认就是局域网模式（MODE=lan），所以不能说「默认本机模式」。
    // 想只留本机要显式加 local。
    console.log('        需要收回时按 Ctrl+C，或用 start.bat local 仅本机启动。');
  }

  console.log('');
  console.log('  停止：Ctrl+C' + (process.platform === 'win32' ? '  或  stop.bat --port ' + PORT : ''));
  console.log('');
  if (!closing) process.emit('judge:ready', netInfo);
});

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  console.log('\n  正在停止接收新连接，等待当前请求结束…');
  server.close(() => {
    console.log('  服务已停止。');
    process.exit(0);
  });
  server.closeIdleConnections?.();
  clearTimeout(networkUpdateTimer);clearInterval(networkMonitor);discovery?.close();localDns?.close();
  clientDownload?.close();
  closeAll();
  setTimeout(() => {
    console.warn('  已达到 ' + Math.round(RUNTIME.shutdownGraceMs / 1000) + ' 秒关闭时限，断开剩余连接。');
    process.exit(0);
  }, RUNTIME.shutdownGraceMs).unref();
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, shutdown);
