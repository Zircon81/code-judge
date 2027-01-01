/**
 * 校区位置与实时天气。
 *
 * 位置由管理员在后台设置，地址通过腾讯位置服务解析为坐标与行政区划，
 * 保存在 data/campus-location.json（不含 Key）；天气按行政区划代码查询并做短时缓存。
 */
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGate } from './gate.js';
import { geocode, mapStatus, staticMapDataUrl, weather as fetchWeather } from './tencent-map.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_DATA_DIR
  ? path.resolve(process.env.PYEXAM_DATA_DIR)
  : path.join(ROOT, 'data');
const CAMPUS_FILE = path.join(DATA_DIR, 'campus-location.json');

const WEATHER_TTL_MS = 10 * 60 * 1000;
const writes = createGate(1);
let weatherCache = { adcode: '', at: 0, data: null };

function clean(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function normalizeRecord(value) {
  if (!value || typeof value !== 'object') return null;
  const lat = Number(value.lat);
  const lng = Number(value.lng);
  const address = clean(value.address, 120);
  if (!address || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    name: clean(value.name, 60) || clean(value.title, 120) || address,
    address,
    region: clean(value.region, 20),
    title: clean(value.title, 120),
    lat,
    lng,
    province: clean(value.province, 60),
    city: clean(value.city, 60),
    district: clean(value.district, 60),
    adcode: clean(value.adcode, 12),
    updatedAt: Number(value.updatedAt) || 0,
  };
}

/** 读取当前校区配置；不存在或损坏时返回 null。 */
export function readCampus() {
  try {
    if (!existsSync(CAMPUS_FILE)) return null;
    return normalizeRecord(JSON.parse(readFileSync(CAMPUS_FILE, 'utf8')));
  } catch { return null; }
}

async function loadWeather(record, { refresh = false } = {}) {
  if (!record?.adcode || !mapStatus().configured) return { data: null, error: '' };
  const now = Date.now();
  if (!refresh && weatherCache.adcode === record.adcode && weatherCache.data && now - weatherCache.at < WEATHER_TTL_MS) {
    return { data: weatherCache.data, error: '' };
  }
  try {
    const data = await fetchWeather(record.adcode);
    weatherCache = { adcode: record.adcode, at: now, data };
    return { data, error: '' };
  } catch (err) {
    return { data: null, error: err.message || '天气获取失败' };
  }
}

/** 管理端状态：位置、天气与静态地图（地图由服务端代理）。 */
export async function campusStatus({ withMap = true, refreshWeather = false } = {}) {
  const record = readCampus();
  const status = mapStatus();
  if (!record) {
    return { configured: false, keyConfigured: status.configured, keySource: status.source, location: null, weather: null, weatherError: '', mapImage: null };
  }
  const [weatherResult, mapImage] = await Promise.all([
    loadWeather(record, { refresh: refreshWeather }),
    withMap && status.configured
      ? staticMapDataUrl({ lat: record.lat, lng: record.lng }).catch(() => null)
      : Promise.resolve(null),
  ]);
  return {
    configured: true,
    keyConfigured: status.configured,
    keySource: status.source,
    location: record,
    weather: weatherResult.data,
    weatherError: weatherResult.error,
    mapImage,
  };
}

/** 学生端 / 公开只读信息：不返回 Key 状态与静态地图 data URL。 */
export async function publicCampusInfo() {
  const status = await campusStatus({ withMap: false });
  if (!status.configured) return { configured: false };
  const loc = status.location;
  return {
    configured: true,
    name: loc.name,
    address: loc.address,
    province: loc.province,
    city: loc.city,
    district: loc.district,
    lat: loc.lat,
    lng: loc.lng,
    weather: status.weather,
  };
}

function validateInput(input) {
  const name = clean(input?.name, 60);
  const address = clean(input?.address, 120);
  const region = clean(input?.region, 20);
  if (address.length < 2) throw badRequest('请输入完整地址（至少 2 个字符）');
  return { name, address, region };
}

/** 保存校区位置：调用腾讯地理编码后原子写入。 */
export async function saveCampus(input) {
  return writes.run(async () => {
    const { name, address, region } = validateInput(input);
    const geo = await geocode(address, { region });
    const record = {
      name: name || geo.title || address,
      address,
      region,
      title: geo.title,
      lat: geo.lat,
      lng: geo.lng,
      province: geo.province,
      city: geo.city,
      district: geo.district,
      adcode: geo.adcode,
      updatedAt: Date.now(),
    };
    await mkdir(DATA_DIR, { recursive: true });
    const temp = CAMPUS_FILE + '.tmp';
    await writeFile(temp, JSON.stringify(record, null, 2) + '\n', 'utf8');
    await rename(temp, CAMPUS_FILE);
    weatherCache = { adcode: '', at: 0, data: null };
    return campusStatus({ withMap: true });
  });
}

/** 清除校区位置配置。 */
export async function clearCampus() {
  return writes.run(async () => {
    try { await unlink(CAMPUS_FILE); } catch (err) { if (err?.code !== 'ENOENT') throw err; }
    weatherCache = { adcode: '', at: 0, data: null };
    return campusStatus({ withMap: false });
  });
}
