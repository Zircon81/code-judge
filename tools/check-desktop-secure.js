/**
 * Windows 桌面端原生安全存储回归。
 *
 * 覆盖：
 *   ① Rust 端：DPAPI 加解密命令、应用数据目录 secure-store 存储、键名白名单校验、命令注册；
 *   ② Tauri 能力与自定义权限：默认与远程（平台窗口）能力均授予 secure-store；
 *   ③ 前端桥接：仅 Windows 桌面（Tauri invoke）启用，浏览器回退；
 *   ④ 令牌接入：启动时迁移旧版 localStorage 明文令牌到原生安全存储并删除明文，
 *      读取/清除优先走原生存储；主页面在 boot 前初始化安全存储。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const setNavigator = value => Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true });
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const out = {};
const verdict = {};
const record = (name, cond) => { out[name] = !!cond; verdict[name] = !!cond; };

/* ---------------- ① Rust 端 ---------------- */
const mainRs = read('desktop/src/main.rs');
record('rustDpapiApis', mainRs.includes('CryptProtectData') && mainRs.includes('CryptUnprotectData')
  && mainRs.includes('CRYPTPROTECT_UI_FORBIDDEN') && mainRs.includes('LocalFree'));
record('rustCommands', mainRs.includes('fn secure_store_get(') && mainRs.includes('fn secure_store_set(')
  && mainRs.includes('fn secure_store_delete('));
record('rustCommandRegistration', ['secure_store_get', 'secure_store_set', 'secure_store_delete']
  .every(name => mainRs.slice(mainRs.indexOf('.invoke_handler(')).includes(name + ',')));
record('rustStoreLocationAndValidation', mainRs.includes('app_data_dir') && mainRs.includes('secure-store')
  && mainRs.includes('fn secure_store_valid_key') && mainRs.includes('b\'/\'') === false
  && mainRs.includes('is_ascii_alphanumeric()'));
record('rustAtomicWriteAndErrors', mainRs.includes('std::fs::rename(&tmp, &file)')
  && mainRs.includes('ErrorKind::NotFound => return Ok(None)')
  && mainRs.includes('ErrorKind::NotFound => Ok(())'));
record('rustTests', mainRs.includes('fn dpapi_roundtrip()') && mainRs.includes('fn secure_store_key_validation()'));

const perm = read('desktop/permissions/secure-store.toml');
record('permissionManifest', perm.includes('identifier = "secure-store"')
  && ['secure_store_get', 'secure_store_set', 'secure_store_delete'].every(name => perm.includes(`"${name}"`)));
const defaultCap = JSON.parse(read('desktop/capabilities/default.json'));
const remoteCap = JSON.parse(read('desktop/capabilities/platform-remote.json'));
record('capabilityDefault', (defaultCap.permissions || []).includes('secure-store'));
record('capabilityPlatformRemote', (remoteCap.permissions || []).includes('secure-store')
  && (remoteCap.remote?.urls || []).some(u => u.includes('code-judge.com')));

/* ---------------- ② 前端桥接模块 ---------------- */
const bridge = read('public/js/secure-store.js');
record('bridgeNativeDetection', bridge.includes('__TAURI__') && bridge.includes('__TAURI_INTERNALS__')
  && bridge.includes('Windows') && bridge.includes("invoke('secure_store_get'")
  && bridge.includes("invoke('secure_store_set'") && bridge.includes("invoke('secure_store_delete'"));
record('bridgeFallbackSafe', bridge.includes('catch { return null; }') && bridge.includes('catch { return false; }'));

const calls = [];
const native = new Map();
setNavigator({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' });
globalThis.__TAURI_INTERNALS__ = {
  invoke: async (cmd, args) => {
    calls.push(cmd);
    if (cmd === 'secure_store_get') return native.has(args.key) ? native.get(args.key) : null;
    if (cmd === 'secure_store_set') { native.set(args.key, args.value); return null; }
    if (cmd === 'secure_store_delete') { native.delete(args.key); return null; }
    throw new Error('unknown command');
  },
};
const bridgeMod = await import('../public/js/secure-store.js');
record('bridgeWindowsDetected', bridgeMod.hasNativeSecureStore() === true);
await bridgeMod.secureSet('remember_token', 'native-token-1');
record('bridgeSetGetDelete', (await bridgeMod.secureGet('remember_token')) === 'native-token-1'
  && calls.includes('secure_store_set') && calls.includes('secure_store_get')
  && (await bridgeMod.secureDelete('remember_token')) === true && native.size === 0 && calls.includes('secure_store_delete'));
setNavigator({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });
delete globalThis.__TAURI_INTERNALS__;
record('bridgeBrowserFallback', bridgeMod.hasNativeSecureStore() === false
  && (await bridgeMod.secureGet('x')) === null && (await bridgeMod.secureSet('x', 'y')) === false);

/* ---------------- ③ 令牌接入（真实模块 + 模拟存储/原生桥） ---------------- */
function makeStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
    clear: () => map.clear(),
    _map: map,
  };
}
const local = makeStorage();
const session = makeStorage();
const native2 = new Map();
globalThis.localStorage = local;
globalThis.sessionStorage = session;
setNavigator({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });
globalThis.__TAURI_INTERNALS__ = {
  invoke: async (cmd, args) => {
    if (cmd === 'secure_store_get') return native2.get(args.key) ?? null;
    if (cmd === 'secure_store_set') { native2.set(args.key, args.value); return null; }
    if (cmd === 'secure_store_delete') { native2.delete(args.key); return null; }
    return null;
  },
};
local.setItem('pyexam_remember', 'legacy-plain-token');
const api = await import('../public/js/api.js');
const had = await api.initSecureStore();
record('nativeMigration', had === true && native2.get('remember_token') === 'legacy-plain-token'
  && local.getItem('pyexam_remember') === null && api.hasRememberedToken() === true);
record('nativeGetToken', api.getToken() === 'legacy-plain-token');
api.clearAuth();
await new Promise(r => setTimeout(r, 20));
record('nativeClearAuth', native2.has('remember_token') === false && api.getToken() === ''
  && api.hasRememberedToken() === false && session.getItem('pyexam_token') === null);
const apiSrc = read('public/js/api.js');
record('apiUsesSecureStore', apiSrc.includes("import { hasNativeSecureStore, secureGet, secureSet, secureDelete } from './secure-store.js'")
  && apiSrc.includes('export async function initSecureStore()') && apiSrc.includes("const SECURE_TOKEN_KEY = 'remember_token'")
  && apiSrc.includes('void secureSet(SECURE_TOKEN_KEY, token)') && apiSrc.includes('void secureDelete(SECURE_TOKEN_KEY)'));
const mainSrc = read('public/js/main.js');
record('bootHydratesBeforeAuth', mainSrc.includes('api.initSecureStore().catch(() => {}).finally(() => initLanguages().finally(() => boot()))'));

const failed = Object.entries(out).filter(([, value]) => !value);
console.log(JSON.stringify({ ...out, allOk: failed.length === 0 }, null, 1));
if (failed.length) process.exitCode = 1;
