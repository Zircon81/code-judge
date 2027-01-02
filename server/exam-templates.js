/**
 * 考试模板。
 *
 * 把「一场考试的配置」存下来反复用：名称、题单、时长、技术栈、应考范围。
 * 模板不绑定具体开始时间 —— 开始时间由发布时或定时任务决定，
 * 否则一个模板只能用在同一个时刻，失去复用意义。
 *
 * 落盘 data/exam-templates.json（读-改-写串行 + 临时文件原子替换）。
 */
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DATA_DIR, SCHEDULER } from './config.js';
import { createGate } from './gate.js';

const TEMPLATES_FILE = path.join(DATA_DIR, 'exam-templates.json');
const gate = createGate(1);

const MIN_DURATION_MS = 60 * 1000;
const MAX_DURATION_MS = 8 * 60 * 60 * 1000;
const MAX_NAME = 80;
const MAX_NOTE = 240;

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

async function readAll() {
  try {
    const raw = await readFile(TEMPLATES_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : parsed?.templates;
    return Array.isArray(list) ? list.filter(item => item && typeof item === 'object') : [];
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw new Error('无法读取考试模板，请检查数据文件', { cause: err });
  }
}

async function writeAll(list) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = TEMPLATES_FILE + '.tmp-' + process.pid;
  await writeFile(tmp, JSON.stringify({ updatedAt: Date.now(), templates: list }, null, 2), 'utf8');
  await rename(tmp, TEMPLATES_FILE);
}

/** 清洗模板字段；缺省值沿用发布表单的默认值。 */
function normalize(input = {}, base = {}) {
  const name = String(input.name ?? base.name ?? '').trim().slice(0, MAX_NAME);
  if (!name) throw fail('模板名称不能为空');
  const title = String(input.title ?? base.title ?? name).trim().slice(0, 60) || name.slice(0, 60);

  const rawIds = input.questionIds ?? base.questionIds ?? [];
  if (!Array.isArray(rawIds)) throw fail('模板题单必须是数组');
  const questionIds = [...new Set(rawIds.map(id => String(id || '').trim()).filter(Boolean))];

  const rawDuration = Number(input.durationMs ?? base.durationMs ?? 3600000);
  const durationMs = Number.isFinite(rawDuration)
    ? Math.min(MAX_DURATION_MS, Math.max(MIN_DURATION_MS, Math.round(rawDuration)))
    : 3600000;

  const langRaw = String(input.language ?? base.language ?? '').toLowerCase();
  const language = ['python', 'c', 'cpp'].includes(langRaw) ? langRaw : '';

  const idsOf = value => (Array.isArray(value)
    ? [...new Set(value.map(id => String(id || '').trim()).filter(Boolean))]
    : []);
  const participants = idsOf(input.participants ?? base.participants);
  const classIds = idsOf(input.classIds ?? base.classIds);
  const note = String(input.note ?? base.note ?? '').trim().slice(0, MAX_NOTE);

  return { name, title, questionIds, durationMs, language, participants, classIds, note };
}

/** 列出全部模板（最近更新的在前）。 */
export async function listTemplates() {
  const list = await readAll();
  return list.slice().sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

export async function getTemplate(id) {
  const list = await readAll();
  return list.find(item => item.id === id) || null;
}

/**
 * 新建或更新模板。
 * 传 id 且存在则更新（保留创建信息、递增使用计数不在这里管）；
 * 未传 id 或找不到则新建。
 */
export async function saveTemplate(input = {}, actor = '') {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('模板内容格式不正确');
  const id = typeof input.id === 'string' ? input.id.trim() : '';

  return gate.run(async () => {
    const list = structuredClone(await readAll());
    const now = Date.now();
    const idx = id ? list.findIndex(item => item.id === id) : -1;
    const base = idx >= 0 ? list[idx] : {};
    const clean = normalize(input, base);

    if (idx >= 0) {
      list[idx] = {
        ...base,
        ...clean,
        id,
        updatedAt: now,
        updatedBy: String(actor || ''),
      };
      await writeAll(list);
      return list[idx];
    }

    if (list.length >= SCHEDULER.maxTemplates) {
      throw fail(`模板数量已达到上限（${SCHEDULER.maxTemplates} 个），请先删除不用的模板`, 409);
    }
    const template = {
      ...clean,
      id: 'tpl-' + randomUUID().slice(0, 8),
      createdAt: now,
      updatedAt: now,
      createdBy: String(actor || ''),
      updatedBy: String(actor || ''),
    };
    list.push(template);
    await writeAll(list);
    return template;
  });
}

export async function removeTemplate(id) {
  const target = String(id || '').trim();
  if (!target) throw fail('缺少模板 id');
  return gate.run(async () => {
    const list = structuredClone(await readAll());
    const idx = list.findIndex(item => item.id === target);
    if (idx < 0) throw fail('模板不存在', 404);
    const [gone] = list.splice(idx, 1);
    await writeAll(list);
    return gone;
  });
}

/** 测试用：清空模板（不暴露给路由）。 */
export async function clearTemplates() {
  return gate.run(async () => {
    await writeAll([]);
    return true;
  });
}
