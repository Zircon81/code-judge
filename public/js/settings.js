/**
 * 用户设置（跟账号走）。
 *
 * 「我的界面长什么样」应该是**跟着账号**的，不是跟着这台机器的：
 *
 *   · 换浏览器 / 换设备 → 主题、字号、分栏比例、编辑器高度全都还在
 *   · 同一台机器换账号 → 不串味（A 的深色主题不会被 B 继承）
 *
 * 以前这些都只存在 localStorage 里，于是两头都不成立。
 * 现在服务端按 userId 存权威副本（`data/user-settings.json`），
 * 本地只当缓存 —— 断网也能用，切回来时会和服务端对齐。
 *
 * 用法：
 *
 *   import { getSetting, setSetting, syncSettings } from './settings.js';
 *
 *   const ratio = getSetting('splitRatio', 0.5);
 *   setSetting('splitRatio', 0.6);
 *
 * 设置变了要重新作用到界面上（比如主题），用 onSettingsChange 订阅：
 *
 *   onSettingsChange((changed) => {
 *     if (changed.includes('theme')) applyTheme(getSetting('theme', 'auto'));
 *   });
 */
import * as api from './api.js';
import { state } from './state.js';

/** 本地缓存的键前缀（按 userId 分）。 */
const PREFIX = 'pyexam:u:';

/** 推送服务端前的防抖毫秒 —— 拖分栏时不该每帧发一次请求。 */
const PUSH_DEBOUNCE_MS = 800;

const listeners = new Set();

/** 每个账号有独立的待同步队列，刷新和离线也能恢复。 */
const pendingByUser = new Map();
let pushTimer = null;
let pushing = false;
const pendingKey = uid => `${PREFIX}${uid}:pending-settings`;
function pendingFor(uid) {
  if (!pendingByUser.has(uid)) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(pendingKey(uid)) || '{}'); } catch { /* localStorage may be unavailable */ }
    pendingByUser.set(uid, saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {});
  }
  return pendingByUser.get(uid);
}
function persistPending(uid) {
  try { localStorage.setItem(pendingKey(uid), JSON.stringify(pendingFor(uid))); } catch { /* memory fallback */ }
}
function localKey(key) {
  return PREFIX + (state.user?.id || 'anon') + ':' + key;
}

/**
 * 读一个设置。
 *
 * 顺序：按用户的本地键 → 旧的全局键（升级迁移）→ 调用方给的默认值。
 *
 * @param {string} key
 * @param {*} [fallback]
 */
export function getSetting(key, fallback = undefined) {
  try {
    const scoped = localStorage.getItem(localKey(key));
    if (scoped !== null) return JSON.parse(scoped);
  } catch { /* 存储坏了就往下走 */ }

  /* 旧版本只有裸键（不带用户），迁移时读一次 */
  try {
    const legacy = localStorage.getItem(key);
    if (legacy !== null) return JSON.parse(legacy);
  } catch { /* 忽略 */ }

  return fallback;
}

/**
 * 写一个设置。
 *
 * 本地立刻生效（界面不等网络），服务端防抖后同步。
 *
 * @param {string} key
 * @param {*} value
 */
export function setSetting(key, value) {
  try {
    localStorage.setItem(localKey(key), JSON.stringify(value));
  } catch { /* 隐私模式忽略 */ }

  const uid=state.user?.id;
  if(uid){pendingFor(uid)[key]=value;persistPending(uid);schedulePush();}

  notify([key]);
}

/** 防抖推送。 */
if(typeof window!=='undefined')window.addEventListener('online',()=>{if(state.user?.id)schedulePush();});

function schedulePush() {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(pushNow, PUSH_DEBOUNCE_MS);
}

/** 真正推给服务端。 */
async function pushNow() {
  pushTimer = null;
  const uid=state.user?.id;
  if(!uid||pushing)return;
  const pending=pendingFor(uid),patch={...pending};
  if(!Object.keys(patch).length)return;
  pushing=true;
  try {
    await api.saveUserSettings(patch);
    for(const [key,value] of Object.entries(patch))if(JSON.stringify(pending[key])===JSON.stringify(value))delete pending[key];
    persistPending(uid);
    if(state.user?.id&&Object.keys(pendingFor(state.user.id)).length)schedulePush();
  } catch { /* 保留队列，登录、刷新或重新联网后继续同步 */ }
  finally { pushing=false; }
}

/** 登录后与服务器对齐，同时恢复已缓存或尚未同步的设置。 */
export async function syncSettings() {
  const uid=state.user?.id;
  if(!uid)return [];
  const prefix=PREFIX+uid+':',pending=pendingFor(uid);
  const keys=new Set(Object.keys(pending));
  try {
    for(let i=0;i<localStorage.length;i++){
      const key=localStorage.key(i);
      if(key?.startsWith(prefix)&&key!==pendingKey(uid))keys.add(key.slice(prefix.length));
    }
  }catch{}
  // 恢复布局时即使本地值与服务器相同也要通知订阅者。
  ['pyexam:editor-h','pyexam:split','pyexam:font-size','theme'].forEach(key=>keys.add(key));
  notify([...keys]);
  const dirtyAtStart=new Set(Object.keys(pending));
  let server;
  try { server=(await api.getUserSettings())?.settings||{}; } catch { return [...keys]; }
  if(state.user?.id!==uid)return [];
  for(const [key,value] of Object.entries(server)){
    if(key==='at'||dirtyAtStart.has(key)||Object.hasOwn(pending,key))continue;
    keys.add(key);
    try{localStorage.setItem(localKey(key),JSON.stringify(value));}catch{}
  }
  notify([...keys]);
  if(Object.keys(pending).length)schedulePush();
  return [...keys];
}

/**
 * 订阅设置变化。
 *
 * @param {(changed:string[]) => void} fn
 * @returns {() => void} 取消订阅
 */
export function onSettingsChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 通知订阅者。 */
function notify(changed) {
  for (const fn of listeners) {
    try { fn(changed); } catch { /* 一个订阅者出错不该影响别人 */ }
  }
}

/** 登出时取消当前定时器，未同步的设置继续保存在原账号队列。 */
export function resetPending() {
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
}
