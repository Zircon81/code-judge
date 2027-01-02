/**
 * 后端调用层。
 *
 * 约定：所有函数失败时抛 Error；调用方决定降级还是报错。
 * 不在这里做 UI 提示，保持纯数据层。
 */
import { CONFIG } from './config.js';
import {
  ensureSession, seal as sealBody, unseal as unsealBody,
  sessionId as sealSessionId, bye as sealBye,
} from './seal.js';

/* ---------------- 令牌存根 ----------------
 * 为什么不只靠 Cookie：HTTPS + 自签证书时，如果浏览器是通过「继续前往」跳过证书错误的，
 * 那个页面会被当成非安全上下文，带 Secure 的 Cookie 会被直接丢掉。
 * 表现是登录接口返回 200，但紧接着 /api/auth/me 就是 401，界面反复退回登录页。
 * 令牌放 sessionStorage、走 Authorization 头，不受这条限制。
 */
import { hasNativeSecureStore, secureGet, secureSet, secureDelete } from './secure-store.js';

const TOKEN_KEY = 'pyexam_token';
const REMEMBER_KEY = 'pyexam_remember';
const REMEMBER_PREF = 'pyexam:remember';
const LAST_USER = 'pyexam:last-user';

/**
 * 当前标签页的令牌优先走 sessionStorage：同一浏览器可以开两个标签页分别登录不同账号。
 * 只有用户勾选「记住我」时才把同一份令牌额外写入 localStorage（服务端会话有效期 30 天），
 * 新开标签页/重新打开浏览器/重启客户端时自动恢复登录，无需再次输入账号密码。
 * 注意：平台只持久化会话令牌与用户名，不在任何地方保存明文密码。
 */
/* Windows 桌面端「记住我」令牌由系统 DPAPI 原生安全存储托管（明文不落 localStorage）。 */
const SECURE_TOKEN_KEY = 'remember_token';
let nativeRemembered = '';
let nativeHydrated = false;

/**
 * 启动时初始化桌面安全存储：读取 DPAPI 托管的长期令牌；若发现旧版明文
 * localStorage 令牌则迁移进安全存储并删除明文。非桌面环境为空操作。
 */
export async function initSecureStore() {
  if (!hasNativeSecureStore()) { nativeHydrated = true; return false; }
  try {
    const stored = await secureGet(SECURE_TOKEN_KEY);
    let legacy = '';
    try { legacy = localStorage.getItem(REMEMBER_KEY) || ''; } catch { legacy = ''; }
    if (stored) nativeRemembered = stored;
    else if (legacy) {
      nativeRemembered = legacy;
      await secureSet(SECURE_TOKEN_KEY, legacy);
    }
    if (legacy) {
      try { localStorage.removeItem(REMEMBER_KEY); } catch { /* 忽略 */ }
    }
    nativeHydrated = true;
    return !!nativeRemembered;
  } catch { nativeHydrated = true; return false; }
}

export function getToken() {
  try {
    const live = sessionStorage.getItem(TOKEN_KEY) || '';
    if (live) return live;
    if (hasNativeSecureStore()) {
      if (nativeRemembered) {
        try { sessionStorage.setItem(TOKEN_KEY, nativeRemembered); } catch { /* 忽略 */ }
        return nativeRemembered;
      }
      return '';
    }
    const saved = localStorage.getItem(REMEMBER_KEY) || '';
    if (saved) sessionStorage.setItem(TOKEN_KEY, saved);
    return saved;
  } catch { return ''; }
}

function setToken(token, remember = false) {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch { /* 隐私模式忽略 */ }
  if (hasNativeSecureStore()) {
    try { localStorage.removeItem(REMEMBER_KEY); } catch { /* 忽略旧明文 */ }
    if (token && remember) {
      nativeRemembered = token;
      void secureSet(SECURE_TOKEN_KEY, token);
    } else {
      nativeRemembered = '';
      void secureDelete(SECURE_TOKEN_KEY);
    }
    return;
  }
  try {
    if (token && remember) localStorage.setItem(REMEMBER_KEY, token);
    else localStorage.removeItem(REMEMBER_KEY);
  } catch { /* 隐私模式忽略 */ }
}

/** 「记住我」偏好：默认开启，用户取消勾选后持久记住选择。 */
export function rememberEnabled() {
  try { return localStorage.getItem(REMEMBER_PREF) !== '0'; } catch { return true; }
}

export function setRememberEnabled(enabled) {
  try {
    if (enabled) localStorage.removeItem(REMEMBER_PREF);
    else localStorage.setItem(REMEMBER_PREF, '0');
  } catch { /* 隐私模式忽略 */ }
}

export function lastUsername() {
  try { return localStorage.getItem(LAST_USER) || ''; } catch { return ''; }
}

export function rememberUsername(username) {
  try {
    if (username) localStorage.setItem(LAST_USER, String(username).slice(0, 64));
  } catch { /* 隐私模式忽略 */ }
}

/** 清除当前标签页令牌与「记住我」令牌（会话失效或主动退出时调用）。 */
export function clearAuth() {
  try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* 忽略 */ }
  try { localStorage.removeItem(REMEMBER_KEY); } catch { /* 忽略 */ }
  if (hasNativeSecureStore()) {
    nativeRemembered = '';
    void secureDelete(SECURE_TOKEN_KEY);
  }
}

/** 当前是否持有「记住我」持久令牌（启动页显示自动登录提示用）。 */
export function hasRememberedToken() {
  if (hasNativeSecureStore()) return !!nativeRemembered;
  try { return !!localStorage.getItem(REMEMBER_KEY); } catch { return false; }
}

export function askTutor(task,material,image,extra){
  const body={task,material,image};
  if(extra?.strength)body.strength=extra.strength;
  if(extra?.model&&extra.model!=='auto')body.model=extra.model;
  if(Number.isFinite(extra?.temperature))body.temperature=extra.temperature;
  if(Number.isFinite(extra?.maxTokens))body.maxTokens=extra.maxTokens;
  if(Number.isFinite(extra?.context))body.context=extra.context;
  if(extra?.thinking)body.thinking=extra.thinking;
  if(extra?.trace)body.trace=extra.trace;
  if(extra?.deep)body.deep=true;
  if(extra?.search){body.search=extra.search;}
  return request('/tutor',{method:'POST',body,timeoutMs:220000});
}
export const validateTutor=body=>request('/tutor-validate',{method:'POST',body,timeoutMs:180000});
export const tutorStatus=()=>request('/tutor-status');
export const aiQuota=()=>request('/ai-quota');
export const aiUsageDetail=()=>request('/ai-usage-detail');
export const adminQuotaList=()=>request('/admin/ai-quota');
export const adminQuotaDetail=id=>request('/admin/ai-quota/'+encodeURIComponent(id));
export const adminQuotaChange=(id,body)=>request('/admin/ai-quota/'+encodeURIComponent(id),{method:'POST',body});
export const aiManagement=body=>request('/ai-management',body?{method:'POST',body}:undefined);
export const aiProviderAction=body=>request('/ai-providers',{method:'POST',body,timeoutMs:60000});
export const userAiProvider=body=>request('/user/ai-provider',body?{method:'POST',body,timeoutMs:60000}:undefined);
export const p1Request=body=>request('/p1',{method:'POST',body,timeoutMs:180000});
export const knowledgeRequest=body=>request('/knowledge',{method:'POST',body,timeoutMs:300000});

export const chatRequest=body=>request('/chat',{method:'POST',body,timeoutMs:220000});
export const aiPrompts=body=>request('/ai-prompts',{method:'POST',body,timeoutMs:180000});
export const aiSkills=()=>request('/ai-skills',{timeoutMs:30000});
export const adminAIUsage=()=>request('/admin/ai-usage',{timeoutMs:60000});
export const adminAIDashboard=()=>request('/admin/ai-dashboard',{timeoutMs:30000});
export const adminAIEvalBatches=(params={})=>{
  const query=new URLSearchParams();
  for(const [key,value] of Object.entries(params||{}))if(value!==undefined&&value!==null&&value!=='')query.set(key,String(value));
  const tail=query.toString();
  return request('/admin/ai-eval-batches'+(tail?'?'+tail:''),{timeoutMs:30000});
};
export const adminAIEvalBatchAction=body=>request('/admin/ai-eval-batches',{method:'POST',body,timeoutMs:60000});
export function adminExportAIEvalBatches(format='json',ids=[]){
  const query=new URLSearchParams({format:format==='csv'?'csv':'json'});
  if(Array.isArray(ids)&&ids.length)query.set('ids',ids.join(','));
  const d=new Date();
  const stamp=`${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;
  return downloadCsv('/admin/ai-eval-batches/export?'+query.toString(),`ai-eval-batches-${stamp}.${format==='csv'?'csv':'json'}`,30000);
}
export const adminExamSummary=(examId,params={})=>request('/admin/exam-summary',{method:'POST',body:{...params,examId},timeoutMs:180000});
export const adminClassDraft=(classId,kind,params={})=>request('/admin/class-draft',{method:'POST',body:{...params,classId,kind},timeoutMs:180000});

async function readEventStream(res,onEvent){
  const ctype=res.headers.get('content-type')||'';
  if(!ctype.includes('text/event-stream')){
    const data=await res.json().catch(()=>null);
    if(!res.ok||data?.error)throw Error(data?.error||('HTTP '+res.status));
    return {fallback:data};
  }
  const reader=res.body.getReader();const decoder=new TextDecoder();let buffer='';
  for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    buffer+=decoder.decode(value,{stream:true});
    let idx;
    while((idx=buffer.indexOf('\n\n'))>=0){
      const block=buffer.slice(0,idx);buffer=buffer.slice(idx+2);
      for(const line of block.split('\n')){
        if(!line.startsWith('data:'))continue;
        try{onEvent(JSON.parse(line.slice(5).trim()));}catch{/* ignore */}
      }
    }
  }
  return {fallback:null};
}
/** 带令牌的请求收到 401：通知界面会话失效（登录/注册与安全遥测除外）。 */
function notifyUnauthorized(pathname, data) {
  try {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('pyexam:unauthorized', {
      detail: { message: data?.error || '', pathname },
    }));
  } catch { /* 非浏览器环境忽略 */ }
}

/* 弱网与离线：所有请求共用的状态判断与慢请求事件。 */
const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
function offlineError() {
  return Object.assign(new Error('当前处于离线状态，请恢复网络连接后重试'), { status: 0, offline: true, data: null });
}
function announceSlow(pathname, method = 'GET') {
  if (typeof document === 'undefined') return () => {};
  const timer = setTimeout(() => {
    try { document.dispatchEvent(new CustomEvent('app-slow', { detail: { path: pathname, method } })); } catch { /* 忽略 */ }
  }, 6000);
  return () => clearTimeout(timer);
}
if (typeof window !== 'undefined' && typeof navigator !== 'undefined') {
  const notify = () => {
    try { document.dispatchEvent(new CustomEvent('app-network', { detail: { online: navigator.onLine !== false } })); } catch { /* 忽略 */ }
  };
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
}
async function streamFetch(pathname,body,{onDelta,onReasoning,onStart,onProgress,signal}={}){
  if (isOffline()) { document.dispatchEvent(new Event('ai-usage-change')); throw offlineError(); }
  let slowTimer = announceSlow(pathname, 'POST');
  const clearSlow = () => { if (slowTimer) { slowTimer(); slowTimer = null; } };
  try{
    const token=getToken();
    let res;
    try {
      res=await fetch(CONFIG.apiBase+pathname,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body),signal});
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      if (isOffline()) throw offlineError();
      throw Object.assign(new Error('无法连接服务器，请检查网络或服务状态后重试'), { status: 0, offline: false, data: null });
    }
    if(!res.ok){
      const data=await res.json().catch(()=>null);
      if(res.status===401&&token)notifyUnauthorized(pathname,data);
      throw Object.assign(Error(data?.error||('HTTP '+res.status)),{status:res.status,data});
    }
    let final=null,error='';
    const {fallback}=await readEventStream(res,event=>{
      if(event.type==='start')onStart?.(event);
      else if(event.type==='progress')onProgress?.(event);
      else if(event.type==='delta'){clearSlow();onDelta?.(event.text||'');}
      else if(event.type==='reasoning'){clearSlow();onReasoning?.(event.text||'');}
      else if(event.type==='done'){clearSlow();final=event;}
      else if(event.type==='error'){clearSlow();error=event.error||'生成失败';}
    });
    if(fallback){if(fallback.error)throw Error(fallback.error);return fallback;}
    if(error)throw Error(error);
    if(!final)throw (signal?.aborted?Object.assign(Error('已停止生成'),{name:'AbortError'}):Error(isOffline()?'网络已断开，已生成内容可能不完整，请恢复网络后重试':'连接中断，已生成内容可能不完整，请重试'));
    return final;
  }finally{clearSlow();document.dispatchEvent(new Event('ai-usage-change'));}
}
/** 流式多轮对话：返回 done 事件数据（含 chat / answer / model）。 */
export const streamChatRequest=(body,handlers)=>streamFetch('/chat-stream',body,handlers);
/** 流式助教单次生成：返回 done 事件数据（含 answer / model）。 */
export const streamTutorRequest=(task,material,{strength,model,temperature,maxTokens,context,thinking,trace,deep,search,onProgress,onDelta,onReasoning,signal}={})=>streamFetch('/tutor',{
  task,material,stream:true,
  ...(strength?{strength}:{}),
  ...(model&&model!=='auto'?{model}:{}),
  ...(Number.isFinite(temperature)?{temperature}:{}),
  ...(Number.isFinite(maxTokens)?{maxTokens}:{}),
  ...(Number.isFinite(context)?{context}:{}),
  ...(thinking?{thinking}:{}),trace,deep,search,
},{onDelta,onReasoning,onProgress,signal});

let adminGuardHandler = null;

/**
 * 注册管理端危险操作确认弹层（admin.js 启动时调用）。
 * 回调接收 (danger, message, isRetry)，返回要附加到请求上的头，或 null 表示取消。
 */
export function setAdminGuardHandler(fn) {
  adminGuardHandler = typeof fn === 'function' ? fn : null;
}

export function adminPermissions() {
  return request('/admin/permissions', { timeoutMs: 6000 });
}

/** 管理端事件中心 */
export function adminEvents(params = {}) {
  const q = new URLSearchParams();
  if (params.limit) q.set('limit', String(params.limit));
  if (params.unread) q.set('unread', '1');
  if (params.level) q.set('level', params.level);
  if (params.scope) q.set('scope', params.scope);
  const tail = q.toString();
  return request('/admin/events' + (tail ? '?' + tail : ''), { timeoutMs: 8000 });
}
export function adminEventsRead(ids) {
  return request('/admin/events/read', { method: 'POST', body: ids ? { ids } : {}, timeoutMs: 8000 });
}
export function adminEventsClear() {
  return request('/admin/events/clear', { method: 'POST', body: {}, timeoutMs: 10000 });
}

/** 反作弊复核工作台：跨考试线索队列与复核结论 */
export function adminProctorReview(params = {}) {
  const q = new URLSearchParams();
  for (const key of ['status', 'kind', 'examId', 'q', 'limit']) {
    if (params[key] !== undefined && params[key] !== null && params[key] !== '') q.set(key, String(params[key]));
  }
  const tail = q.toString();
  return request('/admin/proctor-review' + (tail ? '?' + tail : ''), { timeoutMs: 15000 });
}
export function adminProctorDecision(body) {
  return request('/admin/proctor-review', { method: 'POST', body, timeoutMs: 10000 });
}

/** 考试模板与定时任务 */
export function adminTemplates() {
  return request('/admin/templates', { timeoutMs: 8000 });
}
export function adminSaveTemplate(body) {
  return request('/admin/templates', { method: 'POST', body, timeoutMs: 8000 });
}
export function adminDeleteTemplate(id) {
  return request('/admin/templates/' + encodeURIComponent(id), { method: 'DELETE', timeoutMs: 6000 });
}
export function adminTasks(limit = 100) {
  return request('/admin/tasks?limit=' + encodeURIComponent(String(limit)), { timeoutMs: 8000 });
}
export function adminCreateTask(body) {
  return request('/admin/tasks', { method: 'POST', body, timeoutMs: 8000 });
}
export function adminCancelTask(id) {
  return request('/admin/tasks/' + encodeURIComponent(id), { method: 'DELETE', timeoutMs: 6000 });
}

/** 题库质量分析、数据驾驶舱与自动备份 */
export function adminQuality() {
  return request('/admin/quality', { timeoutMs: 30000 });
}
export function adminDashboard(days = 14) {
  return request('/admin/dashboard?days=' + encodeURIComponent(days), { timeoutMs: 15000 });
}
export function adminBackups() {
  return request('/admin/backups', { timeoutMs: 8000 });
}
export function adminRunBackup() {
  return request('/admin/backups/run', { method: 'POST', body: {}, timeoutMs: 120000 });
}
export function adminDownloadBackup(name) {
  return downloadCsv('/admin/backups/file?name=' + encodeURIComponent(name), name, 120000);
}

async function request(pathname, { method = 'GET', body, headers, signal, timeoutMs = 15000, adminConfirm = false } = {}) {
  if (isOffline() && pathname !== '/health') throw offlineError();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const clearSlow = announceSlow(pathname, method);
  try {
    // body 既可能是对象，也可能已经是序列化好的字符串。
    // 之前无条件再 stringify 一次，会把 '{"a":1}' 变成 '"{\"a\":1}"'，
    // 服务端 JSON.parse 拿到字符串而不是对象，字段全部读不到 —— 表现为莫名其妙的 400。
    const hasBody = body !== undefined && body !== null;

    /*
     * 信封加密。
     *
     * 有会话就把整个 body 换成 `{ seal: { iv, ct } }` ——
     * 抓包的人只能看到一串密文，看不到代码、密码、题号。
     *
     * `seal()` 返回 null（协议不可用、浏览器没有 WebCrypto）时退回明文，
     * 不能让「加密不可用」把整个应用搞瘫。
     *
     * `ensureSession()` 幂等：第一次请求握手一次，之后直接返回。
     * 它自己失败也只会返回 null，不会抛。
     */
    await ensureSession();
    const sid = sealSessionId();
    let payload = hasBody && typeof body === 'object' ? JSON.stringify(body) : body;

    /* AAD 与服务器同规则：方向 + 方法 + 实际请求路径（含前缀与查询串） + 会话 id */
    const sealAad = kind => `${kind}:${String(method || 'GET').toUpperCase()}:${CONFIG.apiBase + pathname}:${sid}`;
    if (hasBody && sid && typeof body === 'object') {
      try {
        const env = await sealBody(body, sealAad('req'));
        if (env) payload = JSON.stringify({ seal: env });
      } catch { /* 用上面那份明文 */ }
    }

    const token = getToken();
    const finalHeaders = {
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(sid ? { 'X-Seal-Id': sid } : {}),
      ...(headers || {}),
    };

    let res;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await fetch(CONFIG.apiBase + pathname, {
          method,
          headers: finalHeaders,
          body: payload,
          signal: signal ? AbortSignal.any([signal,controller.signal]) : controller.signal,
        });
        break;
      } catch (error) {
        if (error?.name === 'AbortError') {
          if (signal?.aborted) throw error;
          throw Object.assign(new Error('请求超时，请检查网络或服务状态后重试'), { status: 0, data: null });
        }
        // 只读 GET 遇到瞬时断网时自动重试一次；写请求不重试，避免重复提交。
        if (attempt === 0 && method === 'GET' && !isOffline()) {
          await new Promise(resolve => setTimeout(resolve, 350));
          continue;
        }
        if (isOffline()) throw offlineError();
        throw Object.assign(new Error('无法连接服务器，请确认服务已启动或网络正常后刷新重试'), { status: 0, data: null });
      }
    }
    const text = await res.text();
    const meteredAI=pathname==='/tutor'||pathname==='/p1'||(pathname==='/chat'&&body?.action==='ask')||(pathname==='/knowledge'&&body?.task==='ask')||(pathname==='/ai-workspace'&&['start','suggestMemory'].includes(body?.action));
    if(method==='POST'&&meteredAI)document.dispatchEvent(new Event('ai-usage-change'));

    /*
     * 响应解密。
     *
     * 服务端在请求带过会话时会把整个 JSON 套信封，并标 `X-Sealed: 1`。
     * 解密失败按「服务端返回了坏数据」处理，而不是拿密文当业务对象 ——
     * 那样错误提示会变成一堆 base64，看不出问题在哪。
     */
    let raw = text;
    if (res.headers.get('X-Sealed') === '1') {
      let envelope = null;
      try { envelope = text ? JSON.parse(text)?.sealed : null; } catch { envelope = null; }

      const opened = envelope ? await unsealBody(envelope, sealAad('res')) : null;
      if (!opened) {
        throw Object.assign(new Error('响应解密失败，请刷新页面'), { status: 0, data: null });
      }
      raw = JSON.stringify(opened);
    }

    let data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch { data = { error: text }; }
    if (!res.ok) {
      /*
       * 危险操作二次确认：服务端要求补充确认信息（缺少或填错）时，
       * 交给管理端注册的确认弹层收集，再带着请求头自动重试一次。
       * 只重试一次（adminConfirm=true 不再进入分支），用户取消则按普通错误抛出。
       */
      if ((data?.code === 'ADMIN_CONFIRM_REQUIRED' || data?.code === 'ADMIN_CONFIRM_INVALID')
        && adminGuardHandler && !adminConfirm) {
        let guardHeaders = null;
        try {
          guardHeaders = await adminGuardHandler(data.danger || {}, data.error || '', data.code === 'ADMIN_CONFIRM_INVALID');
        } catch { guardHeaders = null; }
        if (guardHeaders) {
          return request(pathname, {
            method, body, signal, timeoutMs, adminConfirm: true,
            headers: { ...(headers || {}), ...guardHeaders },
          });
        }
      }
      /*
       * 错误信息带上 hint —— 「提交过于频繁」本身没告诉学生要等多久，
       * 而服务端算好了还剩几秒，白扔可惜。
       */
      const msg = [data?.error || 'HTTP ' + res.status, data?.hint]
        .filter(Boolean)
        .join(' · ');
      /*
       * 会话在使用中途失效（被管理员下线、改密、会话漂移或过期）：
       * 统一通知界面回到登录页说明原因，而不是让每个操作各自报「请先登录」。
       * 登录/注册本身以及安全遥测的 401 属于业务结果，交给调用方处理。
       */
      if (res.status === 401 && token && !pathname.startsWith('/auth/') && pathname !== '/security/telemetry') {
        notifyUnauthorized(pathname, data);
      }
      throw Object.assign(new Error(msg), { status: res.status, data });
    }
    return data;
  } finally {
    clearTimeout(timer);
    clearSlow();
  }
}

export function getHealth() {
  return request('/health', { timeoutMs: 3000 });
}

export async function semanticQuestions(queries){
  return (await request('/question-ai',{method:'POST',body:{queries},timeoutMs:90000})).results;
}
export function getQuestions(examId) {
  const query = examId ? '?examId=' + encodeURIComponent(examId) : '';
  return request('/questions' + query, { timeoutMs: 5000 });
}

/**
 * 组一套卷子。
 *
 * 三种模式共用这个接口，靠 opts.mode 区分：
 *   auto   自测卷：40% 做过 + 60% 新题、难度 3:4:3、抽完打散
 *   mock   真题卷：固定难度梯度、由易到难、不打散
 *   retry  错题卷：只出错题，错得多的排前面
 *
 * 返回题目清单（不含测试点与答案）。
 *
 * @param {{mode?:'auto'|'mock'|'retry', size?:number, topics?:string[]}} opts
 */
export function buildSelfPaper(opts = {}) {
  return request('/practice/paper', {
    method: 'POST',
    body: opts,
    timeoutMs: opts.intelligent?150000:8000,
  });
}

/**
 * 换掉卷子里的一道题。
 *
 * @param {{ids:string[], targetId:string}} opts
 *   ids      当前卷子的题号（顺序不变）
 *   targetId 要换掉的那道
 */
export function replacePaperQuestion(opts = {}) {
  return request('/practice/replace', {
    method: 'POST',
    body: opts,
    timeoutMs: 8000,
  });
}

/** 已保存的卷子，最近更新的在前。 */
export function listSavedPapers() {
  return request('/practice/saved', { timeoutMs: 5000 });
}

/**
 * 保存当前卷子。
 * @param {{id?:string, name?:string, ids:string[], mode?:string}} opts
 *   带 id 是更新，不带是新建。
 */
export function savePaper(opts = {}) {
  return request('/practice/save', {
    method: 'POST',
    body: opts,
    timeoutMs: 5000,
  });
}

export function deleteSavedPaper(id) {
  return request('/practice/save?id=' + encodeURIComponent(id), {
    method: 'DELETE',
    timeoutMs: 5000,
  });
}

/**
 * 性能画像：同一份代码在不同数据规模下的耗时。
 *
 * @param {{questionId:string, code:string, language:string}} opts
 * @returns {Promise<{points:Array<{size:number, ms:number, status:string}>, meaningful:boolean}>}
 */
export function profileCode(opts = {}) {
  return request('/practice/profile', {
    method: 'POST',
    body: opts,
    // 要把全部测试点跑一遍，和判题一个量级
    timeoutMs: 60000,
  });
}

/** 我所有的笔记与题解，按题号索引。 */
export function getNotes() {
  return request('/notes', { timeoutMs: 5000 });
}

/**
 * 保存笔记 / 题解。
 *
 * 只传其中一个字段时，另一个保持原值不动 ——
 * 两个框各存各的，不会互相覆盖。
 *
 * @param {{questionId:string, note?:string, solution?:string}} opts
 */
export function saveNote(opts = {}) {
  return request('/notes', { method: 'POST', body: opts, timeoutMs: 5000 });
}

/**
 * 页面关闭/隐藏时把待保存的笔记立即发出。
 * 走原生 fetch 的 keepalive，页面卸载后请求仍会被浏览器送出；
 * 不带信封加密（服务端兼容明文 JSON），避免关页时异步握手来不及完成。
 */
export function saveNoteKeepalive(questionId, note, solution = '') {
  try {
    if (typeof fetch !== 'function') return false;
    const token = getToken();
    if (!token) return false;
    fetch(CONFIG.apiBase + '/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ questionId, note, solution }),
      keepalive: true,
    }).catch(() => null);
    return true;
  } catch { return false; }
}

/** 收藏的题号列表。 */
export function getFavorites() {
  return request('/favorites', { timeoutMs: 5000 });
}

/**
 * 排行榜：所有人的加权总分。
 *
 * @param {number} [limit=50]
 * @param {string} [classId] 班级 id —— 传了就只排这个班；
 *        学生只能传自己所在的班（服务端校验），管理员任意
 * @returns {Promise<{rows:Array, totalUsers:number, scoring:object,
 *           visibleClasses:Array, className?:string}>}
 */
export function getLeaderboard(limit = 50, classId = '') {
  const q = classId ? '&classId=' + encodeURIComponent(classId) : '';
  return request('/leaderboard?limit=' + limit + q, { timeoutMs: 8000 });
}

/**
 * 改昵称（每月一次）。
 *
 * 被拒时服务端返回 429 和剩余天数，`error` 里已经带了「还需 N 天」，
 * 前端直接显示即可。
 *
 * @param {string} nickname
 * @returns {Promise<{ok:boolean, user:object}>}
 */
export function updateNickname(nickname) {
  return request('/auth/nickname', {
    method: 'POST',
    body: { nickname },
    timeoutMs: 5000,
  });
}

/**
 * 改密码（自己）。
 *
 * 必须提供旧密码 —— 服务端会校验，光有登录态不够。
 * 新密码至少 8 位，且不能和旧密码相同。
 *
 * @param {{oldPassword:string, newPassword:string}} opts
 */
export async function changePassword(opts) {
  const result = await request('/auth/password', {
    method: 'POST',
    body: opts,
    timeoutMs: 8000,
  });
  if (result?.token) setToken(result.token);
  return result;
}

/**
 * 切换收藏。
 * @returns {Promise<{favorited:boolean, count:number}>}
 */
export function toggleFavorite(questionId) {
  return request('/favorites', {
    method: 'POST',
    body: { questionId },
    timeoutMs: 5000,
  });
}

/**
 * 试运行。
 * @param {string} [language] python / c / cpp；不传则服务端按 python 处理。
 *
 * language 必须真的进 body：少了它，界面上切到 C，服务端仍然拿 Python
 * 去解释同一段代码，结果就是「代码是 C 的，判题是 Python 的」。
 */
export function runCode(code, stdin, language = '') {
  return request('/run', { method: 'POST', body: { code, stdin, language }, timeoutMs: 20000 });
}

/**
 * 正式判题。language 同上，漏了会导致编译型语言被判成 Python。
 *
 * examMode 告诉服务端「这是考试」：即使服务端没有对应的考试记录
 * （自测卷、真题卷都是本地发起的），也按考试对待 ——
 * 不返回用例详情、不回传参考答案。
 *
 * 这是客户端自愿上报，理论上可以伪造为 false 来放宽自己。
 * 但卷子本来就是学生给自己出的，放宽只影响他自己；
 * 正式考试的服务端记录才是硬约束。
 */
export function judgeCode(code, questionId, language = '', examMode = false, {
  progressId, timeoutMs = 60000, assignmentId = '', signal,
} = {}) {
  // 判题要跑完全部测试点，留足时间：单点 4 秒 × 测试点数量
  return request('/judge', {
    method: 'POST',
    body: {
      code,
      questionId,
      language,
      examMode: !!examMode,
      progressId,
      /*
       * 作业上下文。
       *
       * 带上它，服务端会把结果写进 `assignments.json` 的 `answers`，
       * **不写** submissions —— 作业的完成度和练习记录是两份独立数据。
       *
       * 只有从「学习 → 作业」进去做题时才带，普通练习为空。
       */
      assignmentId: assignmentId || undefined,
      /*
       * 时区偏移（分钟，和 Date#getTimezoneOffset 同向）。
       *
       * 服务端据此算「这次提交属于哪一天」，用于排行榜的打卡天数。
       * 不带的话只能按服务器时区算 —— UTC+8 的学生凌晨做题会被
       * 算到前一天，跨时区使用时时天数明显偏少。
       */
      tzOffset: new Date().getTimezoneOffset(),
    },
    timeoutMs,signal,
  });
}

export function getJudgeProgress(id) {
  return request('/judge/progress/' + encodeURIComponent(id), { timeoutMs: 2000 });
}

/**
 * 提交记录。
 *
 * scope 区分来源：
 *   'practice' 练习时的提交
 *   'exam'     自测卷 / 真题卷期间的提交
 *   ''（默认） 全部，前端自己分组
 */
export function getSubmissions(limit = 20, scope = '', offset = 0) {
  const query = new URLSearchParams({ limit, scope, offset });
  return request('/submissions?' + query, { timeoutMs: 5000 });
}

/*
 * 服务端草稿。
 *
 * localStorage 按 origin 隔离 —— 重启后地址一变（localhost ↔ 127.0.0.1、
 * 端口改动、局域网 IP 变化），草稿就全看不见了，用户以为代码丢了。
 * 这两条是兜底：本地没有时从这里补，本地有时照样写一份上去。
 */
export function getDrafts() {
  return request('/drafts', { timeoutMs: 6000 });
}

export function putDraft(questionId, lang, code, stdin = '') {
  return request('/drafts', {
    method: 'POST',
    body: { questionId, lang, code, stdin },
    timeoutMs: 6000,
  });
}

/**
 * 页面隐藏或关闭时把待推送的草稿立刻发出去。
 * 走原生 fetch 的 keepalive，页面卸载后请求仍会被浏览器送出；
 * 不带信封加密（服务端兼容明文 JSON），避免关页时异步握手来不及完成。
 */
export function putDraftKeepalive(questionId, lang, code, stdin = '') {
  try {
    if (typeof fetch !== 'function') return false;
    const token = getToken();
    if (!token) return false;
    fetch(CONFIG.apiBase + '/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ questionId, lang, code, stdin }),
      keepalive: true,
    }).catch(() => null);
    return true;
  } catch { return false; }
}

/** 单条记录，含源码。列表接口不带源码，避免一次拉几百 KB。 */
export function getSubmission(id) {
  return request('/submissions/' + encodeURIComponent(id), { timeoutMs: 5000 });
}

export function deleteSubmission(id) {
  return request('/submissions/' + encodeURIComponent(id), { method: 'DELETE', timeoutMs: 5000 });
}

/**
 * 取参考答案。服务端会先确认这道题已通过，否则返回 403。
 * 未通过时会抛错，错误信息就是服务端给的提示。
 */
/**
 * 参考答案。
 * @param {string} questionId
 * @param {string} [language] 指定语言；不传则由服务端选（优先 python）。
 *
 * 第二个参数必须真的拼到 URL 上。之前只保留了一个参数，
 * 调用方传 language 会被静默忽略，服务端永远返回 python 版 ——
 * 表现就是「切到 C 了，参考答案还是 Python」。
 */
export function getSolution(questionId, language = '') {
  const q = language ? '?language=' + encodeURIComponent(language) : '';
  return request('/solution/' + encodeURIComponent(questionId) + q, { timeoutMs: 5000 });
}

export function getStats() {
  return request('/stats', { timeoutMs: 5000 });
}

/* ---------------- 认证 ---------------- */

/** 当前登录用户；未登录时返回 { user: null }，不抛错。 */
export function getMe() {
  return request('/auth/me', { timeoutMs: 4000 });
}

export async function login(username, password, newPassword, remember = false, challenge = null, signals = null, totp = '') {
  const body = { username, password, newPassword };
  if (remember) body.remember = true;
  if (challenge && challenge.token) {
    body.challengeToken = challenge.token;
    body.challengeAnswer = challenge.answer == null ? '' : String(challenge.answer);
  }
  /* 超级管理员两步验证：同一输入框可能是 6 位动态码或一次性恢复码，两者都带上由服务端判定 */
  if (totp) { body.totpCode = String(totp); body.recoveryCode = String(totp); }
  /* 客户端环境信号：服务端用于操控检测（自动化/合成事件）与远程环境检测 */
  if (signals) body.clientSignals = signals;
  const result = await request('/auth/login', {
    method: 'POST',
    body,
    timeoutMs: 8000,
  });
  if (result && result.token) setToken(result.token, remember === true);
  return result;
}

/**
 * 注册。
 *
 * @param {string} username 登录凭据，注册后不可改
 * @param {string} password
 * @param {string} [nickname] 展示名；留空则由服务端回退成用户名
 */
export async function register(username, password, nickname = '', remember = false, signals = null) {
  const body = { username, password, nickname };
  if (remember) body.remember = true;
  if (signals) body.clientSignals = signals;
  const result = await request('/auth/register', {
    method: 'POST',
    body,
    timeoutMs: 8000,
  });
  if (result && result.token) setToken(result.token, remember === true);
  return result;
}

/** 超级管理员两步验证（TOTP）状态与配置 */
export function authTotpStatus() {
  return request('/auth/totp', { timeoutMs: 8000 });
}
export function authTotpAction(body) {
  return request('/auth/totp', { method: 'POST', body, timeoutMs: 10000 });
}

/** 登录后环境遥测：上报操控/远程检测信号，命中高风险时服务端会撤销会话并返回 403。 */
export function securityTelemetry(body) {
  return request('/security/telemetry', { method: 'POST', body, timeoutMs: 8000 });
}

export async function logout() {
  try {
    /*
     * 先作废服务端那份会话密钥（`/api/crypto/bye`），再登出。
     *
     * 顺序不能反：bye 要用当前会话的 X-Seal-Id，token 清掉之后
     * 那条请求照样能发（它不校验登录），但语义上应该先断加密通道。
     */
    try { await sealBye(); } catch { /* 忽略 */ }
    return await request('/auth/logout', { method: 'POST', timeoutMs: 4000 });
  } finally {
    setToken('');
  }
}

/* ---------------- 管理后台（需管理员） ---------------- */

export function adminOverview() {
  return request('/admin/overview', { timeoutMs: 8000 });
}

export function adminUsers() {
  return request('/admin/users', { timeoutMs: 8000 });
}

export function adminSetRole(userId, role) {
  return request(`/admin/users/${encodeURIComponent(userId)}/role`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
    timeoutMs: 6000,
  });
}

export function adminDeleteUser(userId) {
  return request(`/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE', timeoutMs: 6000 });
}

/** 签发一次性临时口令，返回口令及失效时间。 */
export function adminResetPassword(userId) {
  return request(`/admin/users/${encodeURIComponent(userId)}/password`, {
    method: 'POST',
    timeoutMs: 6000,
  });
}

export function adminSubmissions(limit = 50) {
  return request(`/admin/submissions?limit=${limit}`, { timeoutMs: 8000 });
  }

  /**
  * 最近提交（管理员，带筛选）。
  *
  * 筛选在服务端做：列表只取最近 N 条，在客户端筛的话
  * 「更早的第 4 条」永远够不着。
  *
  * @param {{limit?:number, user?:string, questionId?:string, result?:string}} [opts]
  */
export function adminSubmissionsFiltered({
  limit = 50, offset = 0, scope = '', userId = '', user = '', questionId = '', result = '', since = '', until = '',
  paged = false, page = 1,
} = {}) {
  const query = new URLSearchParams({ limit, offset, scope, userId, user, questionId, result, since, until });
  if (paged) { query.set('paged', '1'); query.set('page', page); }
  return request('/admin/submissions?' + query, { timeoutMs: 8000 });
}

/** 题库分页检索（服务端筛选 / 排序 / 分页）。 */
export function adminQuestionsPaged({
  page = 1, pageSize = 20, q = '', topic = '', level = '', status = '', sort = 'code',
} = {}) {
  const query = new URLSearchParams({ paged: '1', page, pageSize });
  if (q) query.set('q', q);
  if (topic) query.set('topic', topic);
  if (level) query.set('level', level);
  if (status) query.set('status', status);
  if (sort) query.set('sort', sort);
  return request('/admin/questions?' + query, { timeoutMs: 10000 });
}

/** 用户分页检索（服务端筛选 / 排序 / 分页）。 */
export function adminUsersPaged({
  page = 1, pageSize = 20, q = '', role = '', classId = '', active = '', sort = 'createdAtDesc',
} = {}) {
  const query = new URLSearchParams({ paged: '1', page, pageSize });
  if (q) query.set('q', q);
  if (role) query.set('role', role);
  if (classId) query.set('classId', classId);
  if (active) query.set('active', active);
  if (sort) query.set('sort', sort);
  return request('/admin/users?' + query, { timeoutMs: 10000 });
}

/**
 * 批量改角色（管理员）。
 *
 * 服务端逐个调 setRole，单个失败（比如「不能降级最后一个管理员」）
 * 不影响其它，返回 `{ done, failed: [{id, name, error}] }`。
 */
export function adminBulkRole(ids, role) {
  return request('/admin/users/bulk', {
    method: 'POST',
    body: { ids, role },
    timeoutMs: 20000,
  });
}

/**
 * 批量删除用户（管理员）。
 *
 * 不可逆：提交记录会变成孤儿（列表里显示「(已删除)」）。
 * 服务端拒绝删除自己和最后一个管理员。
 */
export function adminBulkDeleteUsers(ids) {
  return request('/admin/users/bulk-delete', {
    method: 'POST',
    body: { ids },
    timeoutMs: 30000,
  });
}

/** 批量上下架题目（管理员）。 */
export function adminBulkPublish(ids, published) {
  return request('/admin/questions/bulk-publish', {
    method: 'POST',
    body: { ids, published },
    timeoutMs: 20000,
  });
}

export function adminQuestions() {
  return request('/admin/questions', { timeoutMs: 8000 });
}

/** 单题完整内容（含描述与测试点），题目编辑表单用。 */
export function getQuestion(id) {
  return request('/questions/' + encodeURIComponent(id), { timeoutMs: 6000 });
}

/** 保存题目改动。可改字段：title/description/level/score/inputFormat/outputFormat/limits/hint/starter/tests。 */
export function adminSaveQuestion(id, patch) {
  return request('/admin/questions/' + encodeURIComponent(id), {
    method: 'PUT',
    body: patch,
    timeoutMs: 8000,
  });
}

export function adminValidateQuestion(id, body = {}) {
  return request('/admin/questions/' + encodeURIComponent(id) + '/validate', { method: 'POST', body });
}

export function adminValidateBulkPublish(ids) {
  return request('/admin/questions/validate-bulk-publish', { method: 'POST', body: { ids } });
}

export function adminValidateAndPublish(body) {
  return request('/admin/exams/validate-publish', { method: 'POST', body });
}

export function adminRejudgeQuestion(examId, body) {
  return request('/admin/exams/' + encodeURIComponent(examId) + '/rejudge', { method: 'POST', body });
}

export async function waitForJudgeJob(job, onProgress) {
  for (;;) {
    if (job.status === 'done') return job.result;
    if (job.status === 'failed') throw new Error(job.error || '判题任务失败');
    if (job.progress) onProgress?.(job.progress);
    await new Promise(resolve => setTimeout(resolve, 600));
    job = await request('/admin/judge-jobs/' + encodeURIComponent(job.id), { timeoutMs: 6000 });
  }
}

export function adminGetSolution(id) {
  return request('/admin/solutions/' + encodeURIComponent(id), { timeoutMs: 6000 });
}

export function adminSaveSolution(id, payload) {
  return request('/admin/solutions/' + encodeURIComponent(id), {
    method: 'PUT',
    body: payload,
    timeoutMs: 8000,
  });
}

/** 考试的完整记录（管理员）。 */
export function adminListExams() {
  return request('/exam/list', { timeoutMs: 6000 });
}

/** 管理员收卷。不传 examId 则结束当前进行中的那场。 */
export function adminEndExam(examId) {
  return request('/exam/end', { method: 'POST', body: { examId }, timeoutMs: 8000 });
}

/** 当前模式：practice | exam。服务端据此决定肯给什么数据。 */
export function getMode() {
  return request('/mode', { timeoutMs: 4000 });
}

/** 下发考试（仅管理员）。时间重叠会返回 409。 */
export function startExam(payload) {
  return request('/exam/start', { method: 'POST', body: payload, timeoutMs: 8000 });
}

/** 学生交卷：结束当前这场考试并拿回成绩。 */
export function finishExam() {
  return request('/exam/finish', { method: 'POST', timeoutMs: 8000 });
}

/** 管理员收卷（提前结束，可指定 examId）。 */
export function endExam(examId) {
  return request('/exam/end', { method: 'POST', body: { examId }, timeoutMs: 8000 });
}

/** 考试记录（管理员）。 */
export function listExams() {
  return request('/exam/list', { timeoutMs: 6000 });
}

/** 我的成绩与答题情况。传 examId 可查历史某一场。 */
export function getExamResult(examId) {
  const q = examId ? '?examId=' + encodeURIComponent(examId) : '';
  return request('/exam/result' + q, { timeoutMs: 8000 });
}

/** 我参加过的考试列表，分页。 */
export function getExamHistory(page = 1, size = 10) {
  return request(`/exam/history?page=${page}&size=${size}`, { timeoutMs: 8000 });
}

/** 打卡热力图：最近一年按天的提交次数。 */
export function getHeatmap() {
  return request('/heatmap', { timeoutMs: 8000 });
}

/** 每日一题：按日期固定，同一天所有人拿到同一题。 */
export function getDaily() {
  return request('/daily', { timeoutMs: 6000 });
}

/** 服务端支持哪些语言、哪些已就绪。 */
export function getLanguages() {
  return request('/languages', { timeoutMs: 12000 });
}

/** 单题统计：通过率、尝试次数。 */
export function getQuestionStats(questionId, opened = false) {
  return request('/question-stats?id=' + encodeURIComponent(questionId) + (opened ? '&view=1' : ''), { timeoutMs: 6000 });
}

/** 错题本：最近一次判题没通过的题。 */
export function getMistakes() {
  return request('/mistakes', { timeoutMs: 8000 });
}

export function saveReviewReason(id, reason) {
  return request('/mistakes/' + encodeURIComponent(id), { method: 'PATCH', body: { reason } });
}

/**
 * 下载 CSV。
 * 不用 location.href：那条路只带 Cookie，一旦 Cookie 被浏览器丢弃（跳过证书错误后就会），
 * 下载会变成 401 页面。这里走 fetch，token 由调用处加到 Authorization 头。
 */
async function downloadCsv(pathname, filename, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const token = getToken();
    const res = await fetch(CONFIG.apiBase + pathname, {
      headers: token ? { Authorization: 'Bearer ' + token } : undefined,
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = null; }
      if (res.status === 401 && token) notifyUnauthorized(pathname, data);
      /* 服务端错误是 JSON，直接把整段 JSON 丢给学生看不懂，优先取 error 字段 */
      throw new Error(data?.error || data?.message || text || 'HTTP ' + res.status);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } finally {
    clearTimeout(timer);
  }
}

/** 导出我自己某一场的成绩。 */
export function exportMyResult(examId, filename = '我的成绩.csv') {
  const q = examId ? '?examId=' + encodeURIComponent(examId) : '';
  return downloadCsv('/exam/export' + q, filename);
}

/** 批量导入题目（管理员）。传数组或 { questions: [] }。 */
/** 导出完整题库（含 tests / description），可直接改完再导回来。 */
export function adminExportQuestions() {
  return request('/admin/questions/export', { timeoutMs: 20000 });
}

export function adminImportQuestions(items) {
  return request('/admin/questions/import', {
    method: 'POST',
    body: Array.isArray(items) ? items : { questions: items },
    timeoutMs: 15000,
  });
}

/** 排行榜（管理员）：按通过题数排名。 */
export function adminLeaderboard(classId = '') {
  return request('/admin/leaderboard' + (classId ? '?classId='+encodeURIComponent(classId) : ''), { timeoutMs: 8000 });
}

/** 某场考试的全体成绩（管理员）。 */
export function adminExamResults(examId) {
  return request('/admin/exams/' + encodeURIComponent(examId) + '/results', { timeoutMs: 8000 });
}

/** 某场考试的监考位置地图与考生位置标记（管理员；服务端代理静态地图）。 */
export function adminExamGeoMap(examId, refresh = false) {
  const q = refresh ? '?refresh=1' : '';
  return request('/admin/exams/' + encodeURIComponent(examId) + '/geo-map' + q, { timeoutMs: 12000 });
}

/** 管理员拉取某位考生的最近一帧界面投屏（返回 Blob；无画面时返回 null）。 */
export async function adminExamScreen(examId, uid, stamp = 0) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const token = getToken();
    const res = await fetch(CONFIG.apiBase + '/admin/exams/' + encodeURIComponent(examId) + '/screen?'
      + new URLSearchParams({ uid: String(uid || ''), t: String(stamp || 0) }), {
      headers: token ? { Authorization: 'Bearer ' + token } : undefined,
      signal: controller.signal,
      cache: 'no-store',
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('读取投屏画面失败（HTTP ' + res.status + '）');
    return await res.blob();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 操作审计（管理员）。
 *
 * @param {{limit?:number, action?:string, actor?:string}} [opts]
 */
export function adminVerifyAudit() {
  return request('/admin/audit/verify', { timeoutMs: 30000 });
}

export function adminVerifySubmission(id) {
  return request('/admin/submissions/' + encodeURIComponent(id) + '/verify');
}

export function adminAudit({ limit = 200, offset = 0, ...filters } = {}) {
  const q = new URLSearchParams({ limit, offset, ...filters });
  return request('/admin/audit?' + q.toString(), { timeoutMs: 8000 });
}

/* ---------------- 班级 ---------------- */

/** 全部班级（管理员），每项带展开后的成员列表。 */
export function adminClasses() {
  return request('/admin/classes', { timeoutMs: 10000 });
}

export function adminClassAnalytics(id) {
  return request('/admin/classes/' + encodeURIComponent(id) + '/analytics', { timeoutMs: 20000 });
}

export function adminCreateClass(payload) {
  return request('/admin/classes', { method: 'POST', body: payload, timeoutMs: 10000 });
}

export function adminUpdateClass(id, patch) {
  return request('/admin/classes/' + encodeURIComponent(id), {
    method: 'PATCH',
    body: patch,
    timeoutMs: 10000,
  });
}

export function adminDeleteClass(id) {
  return request('/admin/classes/' + encodeURIComponent(id), {
    method: 'DELETE',
    timeoutMs: 10000,
  });
}

/**
 * 批量加人 / 移人。
 *
 * @param {string} id 班级 id
 * @param {string[]} ids 学生 id
 * @param {'add'|'remove'} mode
 */
export function adminChangeClassMembers(id, ids, mode = 'add') {
  return request('/admin/classes/' + encodeURIComponent(id) + '/members', {
    method: 'POST',
    body: { ids, mode },
    timeoutMs: 15000,
  });
}

/** 学生名单模板（CSV）。 */
export function downloadRosterTemplate(filename) {
  return downloadCsv('/admin/classes/import-template', filename, 30000);
}

/** 导出班级名单（CSV）。 */
export function downloadClassRoster(filename) {
  return downloadCsv('/admin/classes/export', filename, 30000);
}

/**
 * 导入学生名单。
 *
 * @param {string} csv 名单内容
 */
export function adminImportRoster(csv) {
  return request('/admin/classes/import-roster', {
    method: 'POST',
    body: { csv },
    timeoutMs: 60000,
  });
}

/* ---------------- 用户设置 ---------------- */

/**
 * 取当前用户的全部设置（主题、字号、分栏比例……）。
 *
 * 服务端存的是权威副本 —— 这些东西跟着账号走，
 * 换设备、换浏览器都还在。
 */
export function getUserSettings() {
  return request('/user/settings', { timeoutMs: 8000 });
}

/** 合并保存设置（body: { patch }）。 */
export function saveUserSettings(patch) {
  return request('/user/settings', {
    method: 'POST',
    body: { patch },
    timeoutMs: 8000,
  });
}

/* ---------------- 通知偏好 ---------------- */

/**
 * 取当前用户的通知偏好。
 *
 * 服务端存的是权威副本 —— localStorage 按 origin 隔离，
 * 服务器重启后访问地址一变，浏览器就当成另一个站点、本地那份读不到。
 */
export function getNotifyPref() {
  return request('/notify/pref', { timeoutMs: 8000 });
}

/** 保存当前用户的通知偏好。 */
export function saveNotifyPref(pref) {
  return request('/notify/pref', {
    method: 'POST',
    body: { pref },
    timeoutMs: 8000,
  });
}

/* ---------------- 水印 / 访问留痕 / 会话 ---------------- */

/** 水印反查：贴一段文本，还原埋在上面的账号指纹。 */
export function adminResolveWatermark(text) {
  return request('/admin/watermark/resolve', {
    method: 'POST',
    body: { text },
    timeoutMs: 15000,
  });
}

/** 题目访问留痕。 */
export function adminTrace({ userId = '', target = '', kind = '', limit = 200 } = {}) {
  const q = new URLSearchParams();
  if (userId) q.set('userId', userId);
  if (target) q.set('target', target);
  if (kind) q.set('kind', kind);
  if (limit) q.set('limit', String(limit));
  return request('/admin/trace' + (q.toString() ? '?' + q.toString() : ''), { timeoutMs: 15000 });
}

/** 某道题被谁看过。 */
export function adminTraceViewers(questionId) {
  return request('/admin/trace/viewers/' + encodeURIComponent(questionId), { timeoutMs: 15000 });
}

/** 我的在线设备。 */
export function mySessions() {
  return request('/auth/sessions', { timeoutMs: 8000 });
}

/** 踢掉某个会话（前 8 位标识）。 */
export function kickMySession(shortId) {
  return request('/auth/sessions/' + encodeURIComponent(shortId), {
    method: 'POST',
    body: {},
    timeoutMs: 8000,
  });
}

/**
 * 按班级导出某份作业的成绩。
 *
 * @param {string} [settlement] 传 `latest` 或快照 id 时按结算留档导出，
 *        应交人数与完成率取自结算当时的快照，不随班级或题单调整而变化。
 */
export function adminExportAssignmentByClass(id, filename, settlement = '') {
  const q = settlement ? '?settlement=' + encodeURIComponent(settlement) : '';
  return downloadCsv(
    `/admin/assignments/${encodeURIComponent(id)}/export-classes${q}`,
    filename, 30000,
  );
}

/** 结算某份作业：冻结应交名单、题单与完成情况，供事后按留档重新导出。 */
export function adminSettleAssignment(id) {
  return request('/admin/assignments/' + encodeURIComponent(id) + '/settle', {
    method: 'POST',
    body: {},
    timeoutMs: 20000,
  });
}

/* ---------------- 作业 ---------------- */

/** 我的作业列表（学生看自己的，管理员看全部）。 */
export function listAssignments() {
  return request('/assignments', { timeoutMs: 10000 });
}

/** 单份作业详情 + 我的完成情况。 */
export function getAssignment(id) {
  return request('/assignments/' + encodeURIComponent(id), { timeoutMs: 10000 });
}

/** 标记「我交了」。只记时间戳，得分仍从提交记录实时算。 */
export function submitAssignment(id) {
  return request('/assignments/' + encodeURIComponent(id) + '/submit', {
    method: 'POST',
    body: {},
    timeoutMs: 10000,
  });
}

/** 回写「这条截止提醒已经提示过」，让服务端定时推送不再重复发同一档位。 */
export function markAssignmentReminded(id, stage) {
  return request('/assignments/' + encodeURIComponent(id) + '/reminded', {
    method: 'POST',
    body: { stage },
    timeoutMs: 8000,
  });
}

/* 管理端 */

export function adminAssignments() {
  return request('/admin/assignments', { timeoutMs: 10000 });
}

export function adminAssignmentDetail(id) {
  return request('/admin/assignments/' + encodeURIComponent(id), { timeoutMs: 15000 });
}

export function adminCreateAssignment(payload) {
  return request('/admin/assignments', { method: 'POST', body: payload, timeoutMs: 15000 });
}

export function adminUpdateAssignment(id, patch) {
  return request('/admin/assignments/' + encodeURIComponent(id), {
    method: 'PATCH',
    body: patch,
    timeoutMs: 15000,
  });
}

export function adminDeleteAssignment(id) {
  return request('/admin/assignments/' + encodeURIComponent(id), {
    method: 'DELETE',
    timeoutMs: 15000,
  });
}

/**
 * 安全中心（管理员）：封禁 IP、锁定账号、白名单、近期安全事件与统计。
 */
export function adminSecurity() {
  return request('/admin/security', { timeoutMs: 8000 });
}

export function adminSecurityAction(body) {
  return request('/admin/security', { method: 'POST', body, timeoutMs: 8000 });
}

/** 查询任意 IP 的精确归属、网络类型与代理迹象（管理员）。 */
export function adminSecurityLookup(ip) {
  return request('/admin/security/lookup?ip=' + encodeURIComponent(ip), { timeoutMs: 10000 });
}

/** 校区列表与选中校区的位置、天气、高清静态地图（管理员）。refresh 为真时跳过天气缓存。 */
export function adminLocation(refresh = false, campusId = '') {
  const query = new URLSearchParams();
  if (refresh) query.set('refresh', '1');
  if (campusId) query.set('campusId', campusId);
  const tail = query.toString();
  return request('/admin/location' + (tail ? '?' + tail : ''), { timeoutMs: 25000 });
}

/** 保存或清除校区位置（管理员）。 */
export function adminLocationAction(body) {
  return request('/admin/location', { method: 'POST', body, timeoutMs: 20000 });
}

/** 校区交互地图瓦片（管理员；服务端代理腾讯地图瓦片并缓存，返回 Blob）。 */
export async function adminLocationTile(z, x, y, signal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const token = getToken();
    const res = await fetch(CONFIG.apiBase + '/admin/location/tile/'
      + encodeURIComponent(String(z)) + '/' + encodeURIComponent(String(x)) + '/' + encodeURIComponent(String(y)), {
      headers: token ? { Authorization: 'Bearer ' + token } : undefined,
      signal: controller.signal,
    });
    if (!res.ok) throw new Error('读取地图瓦片失败（HTTP ' + res.status + '）');
    return await res.blob();
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/** 校区交互地图高清快照（管理员；服务端按当前视野请求 2 倍静态图并缓存，返回 Blob）。 */
export async function adminLocationSnapshot({ lat, lng, zoom, width, height, signal }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const token = getToken();
    const query = new URLSearchParams({
      lat: String(lat), lng: String(lng), zoom: String(zoom),
      w: String(width), h: String(height),
    });
    const res = await fetch(CONFIG.apiBase + '/admin/location/snapshot?' + query.toString(), {
      headers: token ? { Authorization: 'Bearer ' + token } : undefined,
      signal: controller.signal,
    });
    if (!res.ok) throw new Error('读取地图快照失败（HTTP ' + res.status + '）');
    return await res.blob();
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/** 公开的校区位置与天气（未配置时返回 { configured: false }）。 */
export function getCampusLocation() {
  return request('/location', { timeoutMs: 10000 });
}

/**
 * 系统状态（管理员）：运行时长、内存、判题环境、数据文件体积。
 */
export function adminSystem() {
  return request('/admin/system', { timeoutMs: 10000 });
}

export function adminJudgeStatus() {
  return request('/admin/judge-status', { timeoutMs: 5000 });
}

/**
 * 导出审计日志（管理员）。
 *
 * 带上当前的筛选条件 —— 导出的应该和屏幕上看的是同一批，
 * 否则「筛完看不出问题、导出后发现别的」会很难解释。
 */
export function adminExportAudit({ filename = '操作审计.csv', ...filters } = {}) {
  const q = new URLSearchParams(filters);
  const tail = q.toString() ? '?' + q.toString() : '';
  return downloadCsv('/admin/audit/export' + tail, filename, 30000);
}

/**
 * 数据备份（管理员）。
 *
 * 两种产物，用途不同：
 *
 *   daily  仅用户数据（账号、班级、作业、考试、草稿、笔记、收藏、审计、设置）
 *   full   整站快照：在用户数据之上追加题库、参考解、提交记录、完整性清单
 *
 * 两种都不含密钥文件，密钥需单独保管（见 README 的备份与恢复一节）。
 *
 * @param {string} filename 下载文件名（服务端也会给出一份同规则的备用名）
 * @param {'daily'|'full'} mode
 */
export function adminBackup(filename = 'code-judge-daily.json', mode = 'daily') {
  const q = mode === 'full' ? '?mode=full' : '';
  return downloadCsv('/admin/backup' + q, filename, 120000);
}

/**
 * 校验一份备份（只读）。
 *
 * 检查格式版本、逐文件校验和、当前目录密钥指纹是否与备份匹配。
 * 可在服务运行期间调用，用于在停服恢复之前确认这份备份能不能用。
 *
 * @param {object} snapshot 备份文件的 JSON 内容
 */
export function adminVerifyRestore(snapshot) {
  return request('/admin/restore/verify', {
    method: 'POST',
    body: { snapshot },
    timeoutMs: 60000,
  });
}

/**
 * 在线恢复（不停服）。
 *
 * 服务照常运行，只在恢复的几秒内拒绝写请求。读请求全程可用。
 *
 * @param {object} snapshot 备份文件的 JSON 内容
 * @param {boolean} [force] 校验不通过也强行恢复
 */
export function adminApplyRestore(snapshot, force = false) {
  return request('/admin/restore/apply', {
    method: 'POST',
    body: { snapshot, force },
    timeoutMs: 180000,
  });
}

/** 恢复阶段：idle / draining / swapping / reloading。 */
export function adminRestoreStatus() {
  return request('/admin/restore/status', { timeoutMs: 8000 });
}

/** 导出某场考试的全班成绩（管理员）。 */
export function adminExportExam(examId, filename = '全班成绩.csv') {
  return downloadCsv('/admin/exams/' + encodeURIComponent(examId) + '/export', filename);
}

export function adminExportLearningReport(examId, filename) {
  return downloadCsv('/admin/exams/' + encodeURIComponent(examId) + '/learning-report', filename);
}

/**
 * 导出全部考试记录（管理员）。
 *
 * 只含元信息与交卷统计，不含每人分数 —— 分数按场从
 * `adminExportExam` 拿，那条路径本来就带完整明细。
 */
export function adminExportExams(filename = '考试记录.csv') {
  return downloadCsv('/admin/exams/export', filename);
}

/** 删除一场考试（管理员）。进行中的会返回 409。 */
export function adminDeleteExam(examId) {
  return request('/admin/exams/' + encodeURIComponent(examId), { method: 'DELETE', timeoutMs: 6000 });
}

/** 某场考试的详情（含题目清单）。 */
export function adminGetExam(examId) {
  return request('/admin/exams/' + encodeURIComponent(examId), { timeoutMs: 6000 });
}

/** 修改一场考试。未开始的才能改时间与范围。 */
export function adminUpdateExam(examId, patch) {
  return request('/admin/exams/' + encodeURIComponent(examId), {
    method: 'PATCH',
    body: patch,
    timeoutMs: 8000,
  });
}

/** 上报一次违规，返回该场考试累计次数。 */
export function adminReviewConduct(examId, uid, decision, reason,pid) {
  return request('/admin/exams/'+encodeURIComponent(examId)+'/conduct', {
    method:'POST', body:{uid,decision,reason,pid},
  });
}
export function adminPolicy(id,body) {
  return request('/admin/exams/'+encodeURIComponent(id)+'/policy',{method:'POST',body});
}
export function adminComparison(id,{questionId:qid,a,b,ta,tb}) {
  return request('/admin/exams/'+encodeURIComponent(id)+'/comparison?'+new URLSearchParams({qid,a,b,ta,tb}));
}
export function adminSimilarity(examId, threshold,history,partial,semantic,cross,signal,qid='') {
  return request('/admin/exams/'+encodeURIComponent(examId)+'/similarity?threshold='+threshold+'&history='+(history?1:0)+'&partial='+(partial?1:0)+'&semantic='+(semantic?1:0)+'&cross='+(cross?1:0)+'&qid='+encodeURIComponent(qid),{signal,timeoutMs:semantic?1800000:300000});
}
export function reportViolation(questionId, kind, examId) {
  return request('/exam/violation', {
    method: 'POST',
    body: { questionId, kind, examId },
    timeoutMs: 5000,
  });
}
/** 考试在线心跳：只上报在线/进入/全屏/当前题/无操作时长，不上报输入内容。 */
export function reportPresence(body) {
  return request('/exam/presence', { method: 'POST', body, timeoutMs: 5000 });
}

/** 学生端上传一帧界面投屏（JPEG 二进制直传，不走 JSON 信封/Base64）。 */
export async function uploadExamScreen({ examId, sessionId, blob, width = 0, height = 0 }) {
  if (!blob || !blob.size) return null;
  const token = getToken();
  if (!token) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const query = new URLSearchParams({
      examId: String(examId || ''),
      sessionId: String(sessionId || ''),
      w: String(width || 0),
      h: String(height || 0),
    });
    const res = await fetch(CONFIG.apiBase + '/exam/screen?' + query, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', Authorization: 'Bearer ' + token },
      body: blob,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json().catch(() => ({ ok: true }));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 静态资源也要带令牌：/data/ 下的题库与专题受登录保护，
 * 而这两处走的是原生 fetch（不走 request），不加头就会被兜底的 Cookie 缺失拖成 401。
 */
function authHeaders() {
  const token = getToken();
  return token ? { Authorization: 'Bearer ' + token } : {};
}

/** 读取专题列表（静态文件）。 */
export async function getStaticTopics() {
  const res = await fetch('data/topics.json', { cache: 'no-cache', headers: authHeaders() });
  if (!res.ok) throw new Error('专题列表读取失败：HTTP ' + res.status);
  return res.json();
}


export const adminJudgeLab=body=>request('/admin/judge-lab',{method:'POST',body});

export const aiWorkspace=body=>request('/ai-workspace',{method:'POST',body,timeoutMs:30000});
export const aiMemory=body=>request('/ai-memory',body?{method:'POST',body,timeoutMs:120000}:undefined);
export const aiLanding=body=>request('/ai-landing',{method:'POST',body,timeoutMs:180000});

/* ---------------- 隐私：个人数据导出与账号注销 ---------------- */
export async function privacyExport() {
  return request('/privacy/export', { timeoutMs: 60000 });
}
export async function privacyDelete(password, confirm) {
  return request('/privacy/delete', { method: 'POST', body: { password, confirm }, timeoutMs: 60000 });
}
