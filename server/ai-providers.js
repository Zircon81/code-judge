/**
 * 外部 AI 服务商（OpenAI 兼容协议）与用户个人 API Key。
 *
 * 设计要点：
 *   · 后台可配置多个外部服务商（Base URL + API Key + 模型清单），密钥加密保存；
 *     对外只返回掩码（keyHint），任何接口都不会回显明文或密文。
 *   · 用户可配置自己的 OpenAI 兼容 API Key（个人 API），仅本人使用；
 *     个人 Key 同样加密保存、只显示掩码，使用个人 Key 的调用不计入平台配额。
 *   · 外部调用统一走 /chat/completions 与 /models；流式输出按 SSE 解析。
 *   · 管理员可配置任意 http/https 地址（便于接入本机 Ollama / vLLM）；
 *     普通用户的自定义地址必须是公网 HTTPS，避免被用来探测内网。
 */
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sealText, openText, isSealed } from './vault.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_DATA_DIR ? path.resolve(process.env.PYEXAM_DATA_DIR) : path.join(ROOT, 'data');
const USER_FILE = path.join(DATA_DIR, 'ai-user-keys.json');

/** 常见服务商预设：仅用于预填 Base URL 与建议模型，不包含任何密钥。 */
export const PRESETS = [
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', models: ['deepseek-chat', 'deepseek-reasoner'], vision: [] },
  { id: 'qwen', label: '通义千问（DashScope）', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: ['qwen-plus', 'qwen-max', 'qwen-turbo'], vision: ['qwen-vl-max', 'qwen-vl-plus'] },
  { id: 'kimi', label: 'Kimi（Moonshot）', baseUrl: 'https://api.moonshot.cn/v1', models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'], vision: [] },
  { id: 'zhipu', label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', models: ['glm-4-plus', 'glm-4-flash'], vision: ['glm-4v-plus'] },
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', models: ['gpt-4o-mini', 'gpt-4o'], vision: ['gpt-4o', 'gpt-4o-mini'] },
  { id: 'siliconflow', label: '硅基流动 SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct'], vision: [] },
  { id: 'custom', label: '自定义（OpenAI 兼容）', baseUrl: '', models: [], vision: [] },
];
const PRESET_IDS = new Set(PRESETS.map(item => item.id));
const DEFAULT_PRESET = PRESETS[PRESETS.length - 1];

export function presetOf(id) {
  return PRESETS.find(item => item.id === id) || DEFAULT_PRESET;
}
export function presetLabel(id) {
  return presetOf(id).label;
}
export function presetBaseUrl(id) {
  return presetOf(id).baseUrl || '';
}
export function presetModels(id) {
  const preset = presetOf(id);
  const vision = new Set(preset.vision || []);
  return (preset.models || []).map(name => ({ name, label: name, vision: vision.has(name) }));
}

/* ---------- 密钥展示与校验 ---------- */

/** 只显示首 3 位与末 4 位，中间固定掩码；短 Key 全部遮蔽。 */
export function maskKey(key) {
  const text = String(key || '').trim();
  if (!text) return '';
  if (text.length <= 10) return '••••••';
  return text.slice(0, 3) + '••••' + text.slice(-4);
}

function safeOpen(value) {
  try { return openText(value) || ''; } catch { return ''; }
}

function cleanSecret(value) {
  const text = String(value ?? '').trim();
  if (!text) throw Error('请填写 API Key');
  if (text.length > 300 || /\s/.test(text)) throw Error('API Key 格式无效');
  return text;
}

function isPrivateHost(hostname) {
  const host = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return true;
  if (host === 'localhost' || host === 'localhost.' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const parts = host.split('.').map(Number);
    if (parts.some(n => n < 0 || n > 255)) return true;
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (host.includes(':')) {
    if (host === '::1' || host === '::') return true;
    if (/^(fc|fd|fe80|ff)/i.test(host)) return true;
  }
  return false;
}

/** 规范化 Base URL：去掉末尾斜杠；普通用户仅允许公网 HTTPS。 */
export function normalizeBaseUrl(raw, { admin = false } = {}) {
  const text = String(raw || '').trim();
  if (!text) throw Error('请填写 API 地址（Base URL）');
  let url;
  try { url = new URL(text); } catch { throw Error('API 地址格式无效，请填写完整的 http(s) 地址'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw Error('API 地址仅支持 http 或 https');
  if (url.username || url.password) throw Error('API 地址不能包含用户名或密码');
  if (url.search || url.hash) throw Error('API 地址不能包含查询参数或锚点');
  if (!url.hostname) throw Error('API 地址缺少主机名');
  if (!admin) {
    if (url.protocol !== 'https:') throw Error('个人 API 地址必须使用 HTTPS');
    if (isPrivateHost(url.hostname)) throw Error('个人 API 地址不能指向本机或内网地址');
  }
  const cleaned = text.replace(/\/+$/, '');
  if (cleaned.length > 220) throw Error('API 地址过长');
  return cleaned;
}

export function normalizeModelName(value) {
  const name = String(value ?? '').trim();
  if (!name || name.length > 100 || !/^[A-Za-z0-9][A-Za-z0-9._:\/@+~-]*$/.test(name)) {
    throw Error('模型标识无效：' + (name.slice(0, 40) || '（空）'));
  }
  return name;
}

function normalizeAdminModels(list, max = 20) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const raw = typeof item === 'string' ? { name: item } : (item || {});
    const name = normalizeModelName(raw.name);
    if (seen.has(name)) continue;
    seen.add(name);
    const label = String(raw.label || '').trim().slice(0, 60) || name;
    out.push({ name, label, vision: raw.vision === true });
    if (out.length > max) throw Error('每个服务商最多配置 ' + max + ' 个模型');
  }
  return out;
}

function normalizeModelNames(list, max = 8) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const name = normalizeModelName(typeof item === 'string' ? item : item?.name);
    if (!out.includes(name)) out.push(name);
    if (out.length > max) throw Error('个人 API 最多配置 ' + max + ' 个模型');
  }
  return out;
}

/* ---------- 管理员外部服务商配置（存于 ai-config.json，由 ai-engine 校验调用） ---------- */

export function normalizeProvider(raw, existing = null, { admin = true } = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const id = String(input.id || existing?.id || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{1,23}$/.test(id)) throw Error('服务商标识无效（小写字母开头，2～24 位小写字母、数字或连字符）');
  const preset = PRESET_IDS.has(input.preset) ? input.preset : (PRESET_IDS.has(existing?.preset) ? existing.preset : 'custom');
  const label = (String(input.label ?? existing?.label ?? '').trim() || presetLabel(preset)).slice(0, 40);
  const baseUrl = normalizeBaseUrl(input.baseUrl ?? existing?.baseUrl ?? presetBaseUrl(preset), { admin });
  let apiKey = existing?.apiKey || '';
  if (input.clearKey === true) apiKey = '';
  else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
    const clean = cleanSecret(input.apiKey);
    apiKey = isSealed(clean) ? clean : sealText(clean);
  }
  const models = normalizeAdminModels(input.models !== undefined ? input.models : existing?.models || []);
  if (!models.length) throw Error('每个外部服务商至少配置 1 个模型');
  const enabled = input.enabled === undefined ? existing?.enabled !== false : input.enabled === true;
  return { id, preset, label, baseUrl, apiKey, enabled, models, updatedAt: Date.now() };
}

/** 对外公开的服务商信息：永远不包含 apiKey（明文或密文）。 */
export function publicProvider(provider) {
  const key = safeOpen(provider?.apiKey);
  return {
    id: provider.id,
    preset: provider.preset,
    label: provider.label,
    baseUrl: provider.baseUrl,
    enabled: provider.enabled !== false,
    models: (provider.models || []).map(model => ({ name: model.name, label: model.label || model.name, vision: !!model.vision })),
    hasKey: !!key,
    keyHint: key ? maskKey(key) : '',
    updatedAt: provider.updatedAt || 0,
  };
}

/** 供服务端内部调用外部 API 时读取明文 Key（绝不返回给前端）。 */
export function providerApiKey(provider) {
  return safeOpen(provider?.apiKey);
}

/* ---------- 用户个人 API 配置（data/ai-user-keys.json，密钥加密） ---------- */

let userCache = null;

function readUsers() {
  if (userCache) return userCache;
  try {
    const data = JSON.parse(readFileSync(USER_FILE, 'utf8'));
    userCache = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    userCache = {};
  }
  return userCache;
}

function writeUsers(data) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(USER_FILE + '.tmp', JSON.stringify(data, null, 2), 'utf8');
  renameSync(USER_FILE + '.tmp', USER_FILE);
  userCache = data;
}

export function reloadUserProviders() {
  userCache = null;
}

/** 读取并解密某个用户的个人 API 配置；未配置或不可用时返回 null。 */
export function getUserProvider(userId) {
  if (!userId) return null;
  const raw = readUsers()[userId];
  if (!raw || typeof raw !== 'object') return null;
  const apiKey = safeOpen(raw.apiKey);
  const models = Array.isArray(raw.models) ? raw.models.filter(name => typeof name === 'string' && name) : [];
  if (!apiKey || !raw.baseUrl || !models.length) return null;
  return {
    preset: PRESET_IDS.has(raw.preset) ? raw.preset : 'custom',
    baseUrl: raw.baseUrl,
    apiKey,
    models: models.slice(0, 8),
    defaultModel: models.includes(raw.defaultModel) ? raw.defaultModel : models[0],
    enabled: raw.enabled !== false,
    updatedAt: raw.updatedAt || 0,
  };
}

/** 对外公开的个人 API 配置（掩码展示）。 */
export function publicUserProvider(userId, allowed = true) {
  const raw = readUsers()[userId];
  if (!raw || typeof raw !== 'object') {
    return { configured: false, allowed, preset: 'deepseek', baseUrl: presetBaseUrl('deepseek'), models: [], defaultModel: '', enabled: false, hasKey: false, keyHint: '', updatedAt: 0 };
  }
  const apiKey = safeOpen(raw.apiKey);
  const models = Array.isArray(raw.models) ? raw.models.slice(0, 8) : [];
  return {
    configured: !!apiKey && models.length > 0,
    allowed,
    preset: PRESET_IDS.has(raw.preset) ? raw.preset : 'custom',
    baseUrl: raw.baseUrl || '',
    models,
    defaultModel: models.includes(raw.defaultModel) ? raw.defaultModel : (models[0] || ''),
    enabled: raw.enabled !== false,
    hasKey: !!apiKey,
    keyHint: apiKey ? maskKey(apiKey) : '',
    updatedAt: raw.updatedAt || 0,
  };
}

export function saveUserProvider(userId, input, existing = null, { admin = false } = {}) {
  if (!userId) throw Error('缺少用户身份');
  const raw = input && typeof input === 'object' ? input : {};
  if (raw.clearKey === true && !(typeof raw.apiKey === 'string' && raw.apiKey.trim())) {
    removeUserProvider(userId);
    return publicUserProvider(userId, true);
  }
  const preset = PRESET_IDS.has(raw.preset) ? raw.preset : (existing?.preset || 'custom');
  const baseUrl = normalizeBaseUrl(raw.baseUrl || existing?.baseUrl || presetBaseUrl(preset), { admin });
  let apiKey = existing?.apiKey || '';
  if (raw.clearKey === true) apiKey = '';
  else if (typeof raw.apiKey === 'string' && raw.apiKey.trim()) apiKey = cleanSecret(raw.apiKey);
  if (!apiKey) throw Error('请填写 API Key');
  const models = normalizeModelNames(raw.models !== undefined ? raw.models : existing?.models || [], 8);
  if (!models.length) throw Error('请至少填写 1 个模型');
  const defaultModel = String(raw.defaultModel || existing?.defaultModel || models[0]);
  if (!models.includes(defaultModel)) throw Error('默认模型需在模型列表中');
  const enabled = raw.enabled === undefined ? existing?.enabled !== false : raw.enabled === true;
  const stored = { preset, baseUrl, apiKey: sealText(apiKey), models, defaultModel, enabled, updatedAt: Date.now() };
  const data = { ...readUsers(), [userId]: stored };
  writeUsers(data);
  return publicUserProvider(userId, true);
}

export function removeUserProvider(userId) {
  const data = { ...readUsers() };
  if (Object.hasOwn(data, userId)) {
    delete data[userId];
    writeUsers(data);
  }
}

/* ---------- OpenAI 兼容协议调用 ---------- */

function providerError(message, status = 502) {
  return Object.assign(Error(message), { status });
}

function cleanProviderError(body, apiKey) {
  let text = String(body || '').trim();
  try {
    const parsed = JSON.parse(text);
    const message = parsed?.error?.message || parsed?.error || parsed?.message || '';
    if (message) text = typeof message === 'string' ? message : JSON.stringify(message);
  } catch { /* 非 JSON 错误体保留原文 */ }
  text = text.replace(/\s+/g, ' ').trim();
  if (apiKey) text = text.split(apiKey).join('***');
  return text.slice(0, 240);
}

function providerErrorText(status, body, apiKey) {
  const detail = cleanProviderError(body, apiKey);
  const label = status === 401 || status === 403 ? 'API Key 无效或无权限'
    : status === 404 ? 'API 地址或模型不存在'
      : status === 429 ? '服务商触发频率或额度限制'
        : status >= 500 ? '服务商暂时不可用'
          : '外部 API 请求失败';
  return `${label}（HTTP ${status}）` + (detail ? '：' + detail : '');
}

function messageText(message) {
  const content = message?.content;
  if (Array.isArray(content)) return content.map(part => typeof part === 'string' ? part : (part?.text || '')).join('');
  return typeof content === 'string' ? content : '';
}

/** 提取推理模型的思考内容（DeepSeek 等用 reasoning_content，部分网关用 reasoning / thinking）。 */
function messageReasoning(message) {
  const raw = message?.reasoning_content ?? message?.reasoning ?? message?.thinking;
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) return raw.map(part => typeof part === 'string' ? part : (part?.text || '')).join('');
  return '';
}

/** 把内部消息转换为 OpenAI 兼容格式：纯文本合并为字符串，含图片时保留内容数组。 */
function normalizeMessages(messages) {
  return (Array.isArray(messages) ? messages : []).map(message => {
    const content = message?.content;
    if (Array.isArray(content)) {
      const hasImage = content.some(part => part?.type === 'image_url' || part?.type === 'image');
      if (!hasImage) return { role: message.role, content: content.map(part => typeof part === 'string' ? part : (part?.text || '')).join('\n') };
    }
    return { role: message?.role, content };
  });
}

function basePayload({ model, messages, temperature, maxTokens, json, stream }) {
  const payload = { model, messages: normalizeMessages(messages), stream: !!stream };
  if (Number.isFinite(temperature)) payload.temperature = Math.max(0, Math.min(2, temperature));
  if (Number.isFinite(maxTokens)) payload.max_tokens = Math.max(1, Math.min(8192, Math.round(maxTokens)));
  if (json) payload.response_format = { type: 'json_object' };
  return payload;
}

/** 请求 GET {baseUrl}/models 并返回模型标识列表（最多 300 个）。 */
export async function fetchProviderModels({ baseUrl, apiKey, admin = false }) {
  const base = normalizeBaseUrl(baseUrl, { admin });
  const key = cleanSecret(apiKey);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(base + '/models', {
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw providerError(providerErrorText(res.status, body, key), res.status === 429 ? 429 : 400);
    }
    const data = await res.json().catch(() => null);
    const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : Array.isArray(data) ? data : [];
    const ids = [];
    for (const row of rows) {
      const id = typeof row === 'string' ? row : (row?.id || row?.name || '');
      if (typeof id !== 'string' || !id || id.length > 100 || !/^[A-Za-z0-9][A-Za-z0-9._:\/@+~-]*$/.test(id)) continue;
      if (!ids.includes(id)) ids.push(id);
      if (ids.length >= 300) break;
    }
    if (!ids.length) throw providerError('服务商没有返回可用模型，请检查 API 地址或手动填写模型标识', 422);
    return ids;
  } catch (error) {
    if (controller.signal.aborted) throw providerError('连接服务商超时，请检查 API 地址或网络', 504);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** 非流式 Chat Completions 调用；返回 {answer, model, usage}。 */
export async function externalChat({ baseUrl, apiKey, model, messages, temperature, maxTokens, json, admin = false, signal, timeoutMs = 90000 }) {
  const base = normalizeBaseUrl(baseUrl, { admin });
  const key = cleanSecret(apiKey);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const abort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
  const send = payload => fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: controller.signal,
  });
  try {
    let payload = basePayload({ model, messages, temperature, maxTokens, json, stream: false });
    let res = await send(payload);
    if (res.status === 400) {
      const detail = await res.text().catch(() => '');
      const relaxed = { ...payload };
      delete relaxed.response_format;
      delete relaxed.temperature;
      if (relaxed.response_format !== payload.response_format || relaxed.temperature !== payload.temperature) {
        payload = relaxed;
        res = await send(payload);
      } else {
        throw providerError(providerErrorText(400, detail, key), 400);
      }
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw providerError(providerErrorText(res.status, body, key), res.status === 429 ? 429 : 502);
    }
    const data = await res.json().catch(() => null);
    const choice = data?.choices?.[0];
    const message = choice?.message;
    const answer = messageText(message);
    if (!answer.trim()) throw providerError('外部模型未返回有效内容', 502);
    const reasoning = messageReasoning(message);
    return { answer, model: data?.model || model, usage: data?.usage || null, finishReason: String(choice?.finish_reason || ''), ...(reasoning ? { reasoning } : {}) };
  } catch (error) {
    if (timedOut) throw providerError('外部 API 响应超时，请检查网络或稍后重试', 504);
    if (signal?.aborted || error?.name === 'AbortError') {
      const stop = Error('stopped');
      stop.name = 'AbortError';
      throw stop;
    }
    throw error;
  } finally {
    cleanup();
  }
}

/** 流式 Chat Completions 调用；逐段回调 onDelta / onReasoning；返回 {answer, model, reasoning?}。 */
export async function externalChatStream({ baseUrl, apiKey, model, messages, temperature, maxTokens, json, admin = false, signal, timeoutMs = 145000, onDelta, onReasoning }) {
  const base = normalizeBaseUrl(baseUrl, { admin });
  const key = cleanSecret(apiKey);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const abort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
  const send = payload => fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(payload),
    signal: controller.signal,
  });
  try {
    let payload = basePayload({ model, messages, temperature, maxTokens, json, stream: true });
    let res = await send(payload);
    if (res.status === 400) {
      const detail = await res.text().catch(() => '');
      const relaxed = { ...payload };
      delete relaxed.response_format;
      delete relaxed.temperature;
      if (relaxed.response_format !== payload.response_format || relaxed.temperature !== payload.temperature) {
        payload = relaxed;
        res = await send(payload);
      } else {
        throw providerError(providerErrorText(400, detail, key), 400);
      }
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw providerError(providerErrorText(res.status, body, key), res.status === 429 ? 429 : 502);
    }
    const ctype = res.headers.get('content-type') || '';
    if (ctype.includes('application/json')) {
      const data = await res.json().catch(() => null);
      const choice = data?.choices?.[0];
      const message = choice?.message;
      const text = messageText(message);
      if (!text.trim()) throw providerError('外部模型未返回有效内容', 502);
      const reasoning = messageReasoning(message);
      if (reasoning) onReasoning?.(reasoning);
      onDelta?.(text);
      return { answer: text, model: data?.model || model, finishReason: String(choice?.finish_reason || ''), ...(reasoning ? { reasoning } : {}) };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '', answer = '', reasoning = '', finishReason = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line.startsWith('data:')) continue;
        const chunk = line.slice(5).trim();
        if (!chunk || chunk === '[DONE]') continue;
        try {
          const json = JSON.parse(chunk);
          const choice = json.choices?.[0];
          const delta = choice?.delta;
          const thought = messageReasoning(delta);
          if (thought) { reasoning += thought; onReasoning?.(thought); }
          const content = delta?.content;
          const text = Array.isArray(content) ? content.map(part => part?.text || '').join('') : (typeof content === 'string' ? content : '');
          if (text) { answer += text; onDelta?.(text); }
          if (choice?.finish_reason) finishReason = String(choice.finish_reason);
        } catch { /* 非 JSON 行忽略 */ }
      }
    }
    if (!answer.trim()) throw providerError('外部模型未返回有效内容', 502);
    return { answer, model, finishReason, ...(reasoning ? { reasoning } : {}) };
  } catch (error) {
    if (timedOut) throw providerError('外部 API 响应超时，请检查网络或稍后重试', 504);
    if (signal?.aborted || error?.name === 'AbortError') {
      const stop = Error('stopped');
      stop.name = 'AbortError';
      throw stop;
    }
    throw error;
  } finally {
    cleanup();
  }
}

/** 轻量连通性测试：发送极短请求验证 Base URL、API Key 与模型是否可用。 */
export async function testProvider({ baseUrl, apiKey, model, admin = true }) {
  const name = normalizeModelName(model);
  const began = Date.now();
  const result = await externalChat({
    baseUrl, apiKey, model: name,
    messages: [{ role: 'user', content: '请只回复：OK' }],
    temperature: 0, maxTokens: 16, admin, timeoutMs: 30000,
  });
  return { ok: true, model: result.model || name, answer: String(result.answer || '').slice(0, 80), ms: Date.now() - began };
}
