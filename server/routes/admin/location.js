/**
 * 后台 · 校区位置与天气（腾讯位置服务）。
 *
 *   GET  /api/admin/location[?refresh=1&campusId=]  校区列表与选中校区的位置、天气、高清地图
 *   GET  /api/admin/location/tile/:z/:x/:y          交互地图瓦片（服务端代理腾讯地图并缓存）
 *   POST /api/admin/location              { action: 'save' | 'delete' | 'primary' | 'clear' | 'building-search' | 'building-outline' | 'region-search', ... }
 */
import { fetchTile } from '../../map-tiles.js';

export function createAdminLocationRoutes($ctx) {
  const { sendJson, readBody, audit } = $ctx;
  return async function adminLocationRoutes(req, res, url, parts, route, method, action) {
    if (action !== 'location') return;

    /* 交互地图高清快照：按当前视野返回 scale=2 静态图（二进制，不套 JSON 信封） */
    if (parts[2] === 'snapshot') {
      if (method !== 'GET') return sendJson(res, 405, { error: 'Method Not Allowed' });
      try {
        const mod = await import('../../tencent-map.js');
        const shot = await mod.staticMapSnapshot({
          lat: url.searchParams.get('lat'),
          lng: url.searchParams.get('lng'),
          zoom: url.searchParams.get('zoom'),
          width: url.searchParams.get('w'),
          height: url.searchParams.get('h'),
        });
        res.writeHead(200, {
          'Content-Type': shot.contentType,
          'Content-Length': shot.buffer.length,
          'Cache-Control': 'private, max-age=600',
          'X-Map-Snapshot': shot.cached ? 'hit' : 'miss',
        });
        res.end(shot.buffer);
      } catch (err) {
        return sendJson(res, err.status || 502, { error: err.message });
      }
      return;
    }

    /* 交互地图瓦片：标准 XYZ 坐标，返回二进制图片（不套 JSON 信封） */
    if (parts[2] === 'tile') {
      if (method !== 'GET') return sendJson(res, 405, { error: 'Method Not Allowed' });
      if (parts.length !== 6) return sendJson(res, 400, { error: '瓦片坐标无效' });
      try {
        const tile = await fetchTile(parts[3], parts[4], parts[5]);
        res.writeHead(200, {
          'Content-Type': tile.type,
          'Content-Length': tile.buffer.length,
          'Cache-Control': 'private, max-age=86400',
          'X-Tile-Cache': tile.cached ? 'hit' : 'miss',
        });
        res.end(tile.buffer);
      } catch (err) {
        return sendJson(res, err.status || 502, { error: err.message });
      }
      return;
    }

    const mod = await import('../../campus-location.js');
    const indexMod = await import('../../building-index.js');
    const withIndex = data => ({ ...data, buildingIndex: indexMod.buildingIndexStatus() });

    if (method === 'GET') {
      try {
        const refresh = url.searchParams.get('refresh') === '1';
        const campusId = url.searchParams.get('campusId') || '';
        return sendJson(res, 200, withIndex(await mod.campusStatus({ withMap: true, refreshWeather: refresh, campusId })));
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message });
      }
    }

    if (method === 'POST') {
      const body = await readBody(req);
      const act = String(body?.action || '');
      try {
        if (act === 'region-search') {
          const regions = indexMod.searchRegions(body?.keyword || '', Math.max(1, Math.min(50, Number(body?.limit) || 20)));
          return sendJson(res, 200, { ok: true, regions, buildingIndex: indexMod.buildingIndexStatus() });
        }
        if (act === 'building-search') {
          const outline = await import('../../building-outline.js');
          const candidates = await outline.searchBuildingCandidates(body);
          return sendJson(res, 200, { ok: true, candidates });
        }
        if (act === 'building-outline') {
          const outline = await import('../../building-outline.js');
          const result = await outline.resolveBuildingOutline(body);
          return sendJson(res, 200, { ok: true, outline: result });
        }
        if (act === 'save') {
          const result = await mod.saveCampus(body);
          const loc = result.location || {};
          audit(req, 'location.campus.save', loc.name || loc.address || '',
            `${loc.address || ''} · 允许 ${loc.radiusM} 米 / 警告 ${loc.warnM} 米 / 交卷 ${loc.submitM || '关闭'}`);
          return sendJson(res, 200, { ok: true, ...withIndex(result) });
        }
        if (act === 'delete') {
          const id = String(body?.id || '').trim();
          if (!id) return sendJson(res, 400, { error: '缺少校区标识' });
          const before = mod.readCampuses().find(c => c.id === id);
          const result = await mod.removeCampus(id);
          audit(req, 'location.campus.delete', before?.name || before?.address || id, '');
          return sendJson(res, 200, { ok: true, ...withIndex(result) });
        }
        if (act === 'primary') {
          const id = String(body?.id || '').trim();
          if (!id) return sendJson(res, 400, { error: '缺少校区标识' });
          const result = await mod.setPrimaryCampus(id);
          const loc = result.location || {};
          audit(req, 'location.campus.primary', loc.name || loc.address || id, '');
          return sendJson(res, 200, { ok: true, ...withIndex(result) });
        }
        if (act === 'clear') {
          const result = await mod.clearCampus();
          audit(req, 'location.campus.clear', '', '');
          return sendJson(res, 200, { ok: true, ...withIndex(result) });
        }
        return sendJson(res, 400, { error: '未知操作' });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    return sendJson(res, 405, { error: 'Method Not Allowed' });
  };
}
