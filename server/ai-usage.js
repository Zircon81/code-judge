/**
 * AI 用量统计与双周期配额。
 *
 * 存储 data/ai-usage.json：
 *   { days: { 'YYYY-MM-DD': { requests, tokens, users:{uid:{name,requests,tokens}}, tasks:{}, models:{} } } }
 * 保留最近 31 天。管理员不受配额限制，但同样计入用量。
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGate } from './gate.js';
import { onReload } from './recovery.js';
import { estimateTokens } from './ai-context.js';
import { accessRules } from './ai-engine.js';
import {pushToUser} from './ws.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIRECTORY = process.env.PYEXAM_DATA_DIR ? path.resolve(process.env.PYEXAM_DATA_DIR) : path.join(ROOT, 'data');
const FILE = path.join(DIRECTORY, 'ai-usage.json');
const gate = createGate(1, { maxPending: 8, waitMs: 60000 });
const KEEP_DAYS = 31;

let cache = null;
onReload(() => { cache = null; }, 'ai-usage');

export function dayKey(date = new Date()) {
  const y = date.getFullYear(), m = String(date.getMonth() + 1).padStart(2, '0'), d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function readAll() {
  if (cache) return cache;
  try {
    const data = JSON.parse(await readFile(FILE, 'utf8'));
    cache = data && typeof data === 'object' && data.days && typeof data.days === 'object' ? data : { days: {} };
  } catch { cache = { days: {} }; }
  return cache;
}
async function writeAll(data) {
  await mkdir(DIRECTORY, { recursive: true });
  await writeFile(FILE + '.tmp', JSON.stringify(data, null, 2), 'utf8');
  await rename(FILE + '.tmp', FILE);
  cache = data;
}

function dayOf(data, key = dayKey()) {
  const day = data.days[key] || (data.days[key] = { requests: 0, tokens: 0, users: {}, tasks: {}, models: {} });
  day.users ||= {}; day.tasks ||= {}; day.models ||= {};
  return day;
}

/**
 * 记一次 AI 调用（请求数 +1，token 按输入/输出估算累加）。
 * billable=false 表示使用个人 API Key：仍写入用量统计，但不消耗平台 5 小时 / 每周配额。
 */
export async function recordUsage(user, { task = '', model = '', inputText = '', outputText = '', billable = true } = {}) {
  if (!user?.id) return;
  const inputTokens=estimateTokens(inputText),outputTokens=estimateTokens(outputText);
  const tokens=inputTokens+outputTokens;
  await gate.run(async () => {
    const data = structuredClone(await readAll());
    const now=Date.now();
    if(billable!==false){
      data.windows ||= {};
      const windows=data.windows[user.id] ||= {};
      for(const [key,duration] of Object.entries(WINDOWS)){
        const current=windowAt(windows[key],now);
        if(!current.resetAt)current.resetAt=now+duration;
        current.requests++;current.tokens+=tokens;
        windows[key]=current;
      }
      for(const [id,entry] of Object.entries(data.windows))if(id!==user.id&&Object.values(entry).every(w=>w.resetAt<=now))delete data.windows[id];
    }
    const day = dayOf(data);
    day.requests++; day.tokens += tokens;
    const item = day.users[user.id] || (day.users[user.id] = { name: '', requests: 0, tokens: 0 });
    item.name = user.nickname || user.username || user.id;
    item.requests++; item.tokens += tokens;
    item.inputTokens=(item.inputTokens||0)+inputTokens;item.outputTokens=(item.outputTokens||0)+outputTokens;
    item.entries ||= [];
    item.entries.unshift({at:now,task:String(task).slice(0,100),model:String(model).slice(0,100),inputTokens,outputTokens,tokens,...(billable===false?{personal:true}:{})});
    item.entries.splice(100);
    item.tasks ||= {};item.models ||= {};
    for(const [key,table] of [[task,item.tasks],[model,item.models]])if(key){const bucket=table[key] ||= {requests:0,tokens:0};bucket.requests++;bucket.tokens+=tokens;}
    if (task) day.tasks[task] = (day.tasks[task] || 0) + 1;
    if (model) day.models[model] = (day.models[model] || 0) + 1;
    const keys = Object.keys(data.days).sort();
    while (keys.length > KEEP_DAYS) delete data.days[keys.shift()];
    await writeAll(data);
    pushToUser(user.id,{type:'ai.quota.changed'});
  });
}

const WINDOWS={fiveHour:5*60*60*1000,weekly:7*24*60*60*1000};
function windowAt(value,now){
  return value?.resetAt>now?{...value}:{requests:0,tokens:0,resetAt:null};
}

const LIMIT_KEYS=['fiveHourRequests','fiveHourTokens','weeklyRequests','weeklyTokens'];
function defaultsOf(){const rules=accessRules();return Object.fromEntries(LIMIT_KEYS.map(key=>[key,rules[key]]));}
function quotaFrom(data,user,now=Date.now()){
  const defaults=defaultsOf(),overrides=data.overrides?.[user?.id]||{};
  if(user?.role==='admin')return {unlimited:true,serverTime:now};
  const rules={...defaults,...overrides},stored=data.windows?.[user?.id]||{},windows={};
  for(const key of Object.keys(WINDOWS)){
    const used=windowAt(stored[key],now),requests=rules[key+'Requests'],tokens=rules[key+'Tokens'];
    windows[key]={limitRequests:requests,limitTokens:tokens,usedRequests:used.requests,usedTokens:used.tokens,
      remainingRequests:requests?Math.max(0,requests-used.requests):null,remainingTokens:tokens?Math.max(0,tokens-used.tokens):null,resetAt:used.resetAt};
  }
  return {unlimited:false,windows,defaults,overrides,serverTime:now};
}
/** 两个独立周期从首次计费调用起算，跨重启保留。 */
export async function quotaInfo(user,now=Date.now()){return quotaFrom(await readAll(),user,now);}

/** Personal history survives quota resets; older aggregate-only data remains visible. */
export async function userUsageDetail(user){
  const data=await readAll(),rows=[],recent=[],tasks={},models={};
  const cutoff=new Date();cutoff.setDate(cutoff.getDate()-KEEP_DAYS+1);
  for(const key of Object.keys(data.days).filter(key=>key>=dayKey(cutoff)).sort().reverse().slice(0,KEEP_DAYS)){
    const item=data.days[key]?.users?.[user.id];if(!item)continue;
    rows.push({date:key,requests:item.requests||0,tokens:item.tokens||0,inputTokens:item.inputTokens??null,outputTokens:item.outputTokens??null});
    recent.push(...(item.entries||[]));
    for(const [source,target] of [[item.tasks,tasks],[item.models,models]])for(const [id,bucket] of Object.entries(source||{})){
      const total=target[id] ||= {requests:0,tokens:0};total.requests+=bucket.requests;total.tokens+=bucket.tokens;
    }
  }
  const totals=rows.reduce((result,row)=>({requests:result.requests+row.requests,tokens:result.tokens+row.tokens,inputTokens:result.inputTokens+(row.inputTokens||0),outputTokens:result.outputTokens+(row.outputTokens||0)}),{requests:0,tokens:0,inputTokens:0,outputTokens:0});
  return {quota:quotaFrom(data,user),days:rows,totals,recent:recent.sort((a,b)=>b.at-a.at).slice(0,100),tasks,models};
}
export async function userQuotaList(users){
  const data=await readAll(),now=Date.now();
  return {defaults:defaultsOf(),users:users.map(user=>({id:user.id,username:user.username,nickname:user.nickname,role:user.role,quota:quotaFrom(data,user,now)}))};
}
export async function configureUserQuota(user,body){
  if(user.role==='admin')throw Object.assign(Error('管理员账号不受额度限制'),{status:400});
  const action=body.action;
  if(!['configure','reset'].includes(action))throw Object.assign(Error('无效额度操作'),{status:400});
  let overrides;
  if(action==='configure'){
    const values=body.overrides;
    if(!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).some(key=>!LIMIT_KEYS.includes(key)))throw Object.assign(Error('无效额度配置'),{status:400});
    overrides={};
    for(const key of LIMIT_KEYS){const value=values[key];if(value==null)continue;const max=key.endsWith('Tokens')?5000000:5000;if(!Number.isInteger(value)||value<0||value>max)throw Object.assign(Error('额度必须为 0～'+max+' 的整数'),{status:400});overrides[key]=value;}
  }else if(!['fiveHour','weekly','all'].includes(body.period))throw Object.assign(Error('无效重置周期'),{status:400});
  return gate.run(async()=>{
    if(action==='reset'&&activeUsers.has(user.id))throw Object.assign(Error('该用户正在使用 AI，请等待任务完成后重置'),{status:409});
    const data=structuredClone(await readAll());
    if(action==='configure'){
      data.overrides ||= {};if(Object.keys(overrides).length)data.overrides[user.id]=overrides;else delete data.overrides[user.id];
    }else if(data.windows?.[user.id]){
      if(body.period==='all')delete data.windows[user.id];else delete data.windows[user.id][body.period];
    }
    await writeAll(data);pushToUser(user.id,{type:'ai.quota.changed'});return quotaFrom(data,user);
  });
}

const activeUsers=new Set();
const turnContext=new AsyncLocalStorage();
/** 防止同一学生同时提交多个推理任务绕过余额检查。 */
export async function withQuotaTurn(user,action){
  if(user?.role==='admin')return action();
  /*
   * 同一调用链内的嵌套（如工作台对话中执行多模型协作、文档理解）沿用外层的回合，
   * 不再被自己的「已有 AI 任务正在处理」拦截；其他并发请求仍按用户互斥。
   */
  const held=turnContext.getStore();
  if(held?.has(user.id))return action();
  if(activeUsers.has(user.id))throw Object.assign(Error('已有 AI 任务正在处理，请在任务完成后重试。'),{status:429});
  activeUsers.add(user.id);
  try{return await turnContext.run(new Set([...(held||[]),user.id]),action);}
  finally{activeUsers.delete(user.id);}
}

export async function checkQuota(user) {
  const info=await quotaInfo(user);
  if(info.unlimited)return {ok:true,...info};
  for(const [key,window] of Object.entries(info.windows)){
    const label=key==='fiveHour'?'5 小时':'每周';
    if(window.remainingRequests===0||window.remainingTokens===0)return {ok:false,error:`${label} AI 额度已用完，恢复时间：${new Date(window.resetAt).toLocaleString('zh-CN')}。`};
  }
  return {ok:true,...info};
}

/** 后台用量汇总：最近 N 天，含日汇总、今日用户排行、任务与模型分布。 */
export async function usageSummary(days = 7) {
  const data = await readAll();
  const keys = Object.keys(data.days).sort().reverse().slice(0, Math.max(1, days));
  const rows = keys.map(key => {
    const day = dayOf(data, key);
    const users = Object.entries(day.users || {}).map(([id, item]) => ({ id, name: item.name || id, requests: item.requests || 0, tokens: item.tokens || 0 }))
      .sort((a, b) => b.requests - a.requests);
    return { date: key, requests: day.requests || 0, tokens: day.tokens || 0, usersCount: users.length, users: users.slice(0, 10), tasks: day.tasks || {}, models: day.models || {} };
  });
  const today = rows.find(row => row.date === dayKey()) || { date: dayKey(), requests: 0, tokens: 0, users: [], tasks: {}, models: {} };
  return { generatedAt: Date.now(), days: rows, today: { date: today.date, requests: today.requests, tokens: today.tokens, topUsers: today.users.slice(0, 10), tasks: today.tasks, models: today.models }, rules: accessRules() };
}

/**
 * 配额使用预警（阶段 9.3）：检查仍有活跃计费窗口的用户，
 * 按次数 / Token 已用比例找出达到阈值者，供看板与运营提示使用。
 * 管理员与仅使用个人 API Key 的调用没有计费窗口，不参与。
 */
export async function quotaAlerts({ threshold = 0.8, limit = 5 } = {}) {
  const value = Number(threshold);
  const ratioLimit = Number.isFinite(value) && value > 0 && value <= 1 ? value : 0.8;
  const max = Math.max(1, Math.min(20, Number(limit) || 5));
  const data = await readAll();
  const now = Date.now();
  const defaults = defaultsOf();
  const names = new Map();
  for (const day of Object.values(data.days || {})) {
    for (const [id, item] of Object.entries(day?.users || {})) {
      if (item?.name) names.set(id, item.name);
    }
  }
  const alerts = [];
  let checked = 0;
  for (const [userId, stored] of Object.entries(data.windows || {})) {
    const rules = { ...defaults, ...(data.overrides?.[userId] || {}) };
    let worst = null;
    for (const key of Object.keys(WINDOWS)) {
      const used = windowAt(stored?.[key], now);
      if (!used.resetAt) continue;
      const limitRequests = Number(rules[key + 'Requests']) || 0;
      const limitTokens = Number(rules[key + 'Tokens']) || 0;
      const ratios = [];
      if (limitRequests > 0) ratios.push({ field: 'requests', used: used.requests, limit: limitRequests, ratio: used.requests / limitRequests });
      if (limitTokens > 0) ratios.push({ field: 'tokens', used: used.tokens, limit: limitTokens, ratio: used.tokens / limitTokens });
      if (!ratios.length) continue;
      checked += 1;
      for (const item of ratios) {
        if (!worst || item.ratio > worst.ratio) worst = { window: key, ...item, resetAt: used.resetAt };
      }
    }
    if (worst && worst.ratio >= ratioLimit) {
      alerts.push({
        userId,
        name: names.get(userId) || userId,
        window: worst.window,
        windowLabel: worst.window === 'fiveHour' ? '5 小时' : '每周',
        field: worst.field,
        used: worst.used,
        limit: worst.limit,
        percent: Math.min(999, Math.round(worst.ratio * 1000) / 10),
        exhausted: worst.ratio >= 1,
        resetAt: worst.resetAt,
      });
    }
  }
  alerts.sort((a, b) => b.percent - a.percent || String(a.name).localeCompare(String(b.name)));
  return {
    threshold: ratioLimit,
    checked,
    total: alerts.length,
    alerts: alerts.slice(0, max),
  };
}
