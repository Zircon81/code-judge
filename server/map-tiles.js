/**
 * 腾讯地图栅格瓦片代理（服务端）。
 *
 * 浏览器只访问本服务的 `/api/admin/location/tile/:z/:x/:y`，由服务端向上游
 * 拉取 256×256 瓦片并在内存中做 LRU 缓存：
 *   - 不向浏览器暴露腾讯域名与 Key，桌面/局域网部署只需服务端可出网；
 *   - 统一校验坐标（缩放级别与 x/y 范围），不做任意 URL 代理；
 *   - 上游坐标是 TMS（y 自下而上），这里接收标准 XYZ（y 自上而下）并翻转；
 *   - 只接受 JPEG / PNG / WebP 图片并限制体积，错误信息不泄露上游地址。
 *
 * 上游模板与参数来自 server/config.js 的 MAP 配置，可用环境变量覆盖。
 */
import { MAP } from './config.js';

const cache = new Map(); // key -> { buffer, type, bytes, at }
const pending = new Map(); // key -> Promise<{ buffer, type }>
let cacheBytes = 0;

function tileError(message, status = 400, code = '') {
  return Object.assign(new Error(message), code ? { code } : {}, { status });
}

/** 校验并归一化瓦片坐标；返回 TMS 翻转后的 y 与子域编号。 */
export function parseTileCoord(z, x, y) {
  const zi = Number(z);
  const xi = Number(x);
  const yi = Number(y);
  if (![zi, xi, yi].every(Number.isInteger) || zi < 0 || xi < 0 || yi < 0) {
    throw tileError('瓦片坐标无效', 400, 'MAP_TILE_COORDS');
  }
  if (zi < MAP.tileMinZoom || zi > MAP.tileMaxZoom) {
    throw tileError('瓦片缩放级别不支持', 400, 'MAP_TILE_ZOOM');
  }
  const size = 2 ** zi;
  if (xi >= size || yi >= size) throw tileError('瓦片坐标超出范围', 400, 'MAP_TILE_COORDS');
  return { z: zi, x: xi, y: yi, tmsY: size - 1 - yi, sub: (xi + yi) % 4 };
}

/** 按图片魔数识别类型，拒绝上游返回的文本/HTML 错误页。 */
export function detectTileType(buffer) {
  if (!buffer || buffer.length < 12) return '';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}

function upstreamUrl(coord, sub) {
  const host = MAP.tileHost.replace('{s}', String(sub)).replace(/\/+$/, '');
  const url = new URL(host + '/tile');
  url.searchParams.set('z', String(coord.z));
  url.searchParams.set('x', String(coord.x));
  url.searchParams.set('y', String(coord.tmsY));
  url.searchParams.set('styleid', String(MAP.tileStyleId));
  url.searchParams.set('version', String(MAP.tileVersion));
  return url;
}

async function pullUpstream(coord) {
  let lastError = null;
  /* 主域名失败时换一个 rt 子域再试一次，避免单个节点波动直接空白 */
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const url = upstreamUrl(coord, (coord.sub + attempt) % 4);
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(MAP.tileTimeoutMs),
        headers: { Accept: 'image/jpeg,image/png,image/webp,image/*', Referer: 'https://map.qq.com/' },
      });
      if (!response.ok) {
        lastError = tileError('地图瓦片暂时不可用', 502, 'MAP_TILE_UPSTREAM');
        continue;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (!buffer.length || buffer.length > MAP.tileMaxBytes) {
        lastError = tileError('地图瓦片体积异常', 502, 'MAP_TILE_UPSTREAM');
        continue;
      }
      const type = detectTileType(buffer);
      if (!type) {
        lastError = tileError('地图瓦片格式异常', 502, 'MAP_TILE_UPSTREAM');
        continue;
      }
      return { buffer, type };
    } catch (err) {
      const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      lastError = tileError(timeout ? '地图瓦片请求超时' : '地图瓦片暂时不可用', 502, 'MAP_TILE_UPSTREAM');
    }
  }
  throw lastError || tileError('地图瓦片暂时不可用', 502, 'MAP_TILE_UPSTREAM');
}

function storeTile(key, entry) {
  if (cache.has(key)) {
    cacheBytes -= cache.get(key).bytes;
    cache.delete(key);
  }
  cache.set(key, entry);
  cacheBytes += entry.bytes;
  while (cache.size > MAP.tileCacheEntries || cacheBytes > MAP.tileCacheBytes) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    const old = cache.get(oldest);
    cache.delete(oldest);
    cacheBytes -= old?.bytes || 0;
  }
}

/**
 * 读取一张瓦片（标准 XYZ 坐标），命中缓存时回源计数不增加。
 * 返回 `{ buffer, type, cached }`；坐标非法 / 上游异常时抛出带 status 的错误。
 */
export async function fetchTile(z, x, y, { refresh = false } = {}) {
  const coord = parseTileCoord(z, x, y);
  const key = `${coord.z}/${coord.x}/${coord.y}`;
  if (!refresh) {
    const hit = cache.get(key);
    if (hit) {
      /* 命中后移到队尾，维持 LRU 顺序 */
      cache.delete(key);
      cache.set(key, hit);
      return { buffer: hit.buffer, type: hit.type, cached: true };
    }
    const running = pending.get(key);
    if (running) {
      const shared = await running;
      return { buffer: shared.buffer, type: shared.type, cached: false };
    }
  }
  const task = (async () => {
    const tile = await pullUpstream(coord);
    storeTile(key, { buffer: tile.buffer, type: tile.type, bytes: tile.buffer.length, at: Date.now() });
    return tile;
  })();
  pending.set(key, task);
  try {
    const tile = await task;
    return { buffer: tile.buffer, type: tile.type, cached: false };
  } finally {
    if (pending.get(key) === task) pending.delete(key);
  }
}

/** 清空瓦片缓存（测试与配置切换时使用）。 */
export function clearTileCache() {
  cache.clear();
  pending.clear();
  cacheBytes = 0;
}

/** 缓存概况（测试/诊断用）。 */
export function tileCacheStats() {
  return { entries: cache.size, bytes: cacheBytes, pending: pending.size };
}
