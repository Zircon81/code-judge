/**
 * Windows 桌面端原生安全存储桥接（系统 DPAPI，用户级加密）。
 *
 * 仅当页面运行在 Windows 桌面客户端（Tauri WebView，存在原生 invoke）时启用；
 * 浏览器环境一律回退到原有存储策略，不改变其它平台行为。
 * 存储内容由 Windows DPAPI 以当前用户凭据加密后落盘（应用数据目录 secure-store/），
 * 明文令牌不再写入 localStorage / 磁盘。
 */
const invokeOf = () => {
  try {
    if (globalThis.__TAURI__?.core?.invoke) return globalThis.__TAURI__.core.invoke;
    if (globalThis.__TAURI_INTERNALS__?.invoke) return globalThis.__TAURI_INTERNALS__.invoke;
  } catch { /* 非桌面环境 */ }
  return null;
};

/** 当前是否运行在 Windows 桌面客户端并可使用原生安全存储。 */
export function hasNativeSecureStore() {
  if (!invokeOf()) return false;
  try {
    const ua = String(globalThis.navigator?.userAgent || globalThis.navigator?.platform || '');
    return /Windows/i.test(ua);
  } catch { return false; }
}

export async function secureGet(key) {
  const invoke = invokeOf();
  if (!invoke) return null;
  try {
    const value = await invoke('secure_store_get', { key: String(key || '') });
    return typeof value === 'string' ? value : null;
  } catch { return null; }
}

export async function secureSet(key, value) {
  const invoke = invokeOf();
  if (!invoke) return false;
  try {
    await invoke('secure_store_set', { key: String(key || ''), value: String(value ?? '') });
    return true;
  } catch { return false; }
}

export async function secureDelete(key) {
  const invoke = invokeOf();
  if (!invoke) return false;
  try {
    await invoke('secure_store_delete', { key: String(key || '') });
    return true;
  } catch { return false; }
}
