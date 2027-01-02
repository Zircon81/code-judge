/**
 * 后台 · 校区位置与天气（腾讯位置服务）。
 *
 *   GET  /api/admin/location[?refresh=1&campusId=]  校区列表与选中校区的位置、天气、高清地图
 *   POST /api/admin/location              { action: 'save' | 'delete' | 'primary' | 'clear', ... }
 */
export function createAdminLocationRoutes($ctx) {
  const { sendJson, readBody, audit } = $ctx;
  return async function adminLocationRoutes(req, res, url, parts, route, method, action) {
    if (action !== 'location') return;

    const mod = await import('../../campus-location.js');

    if (method === 'GET') {
      try {
        const refresh = url.searchParams.get('refresh') === '1';
        const campusId = url.searchParams.get('campusId') || '';
        return sendJson(res, 200, await mod.campusStatus({ withMap: true, refreshWeather: refresh, campusId }));
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message });
      }
    }

    if (method === 'POST') {
      const body = await readBody(req);
      const act = String(body?.action || '');
      try {
        if (act === 'save') {
          const result = await mod.saveCampus(body);
          const loc = result.location || {};
          audit(req, 'location.campus.save', loc.name || loc.address || '',
            `${loc.address || ''} · 允许 ${loc.radiusM} 米 / 警告 ${loc.warnM} 米 / 交卷 ${loc.submitM || '关闭'}`);
          return sendJson(res, 200, { ok: true, ...result });
        }
        if (act === 'delete') {
          const id = String(body?.id || '').trim();
          if (!id) return sendJson(res, 400, { error: '缺少校区标识' });
          const before = mod.readCampuses().find(c => c.id === id);
          const result = await mod.removeCampus(id);
          audit(req, 'location.campus.delete', before?.name || before?.address || id, '');
          return sendJson(res, 200, { ok: true, ...result });
        }
        if (act === 'primary') {
          const id = String(body?.id || '').trim();
          if (!id) return sendJson(res, 400, { error: '缺少校区标识' });
          const result = await mod.setPrimaryCampus(id);
          const loc = result.location || {};
          audit(req, 'location.campus.primary', loc.name || loc.address || id, '');
          return sendJson(res, 200, { ok: true, ...result });
        }
        if (act === 'clear') {
          const result = await mod.clearCampus();
          audit(req, 'location.campus.clear', '', '');
          return sendJson(res, 200, { ok: true, ...result });
        }
        return sendJson(res, 400, { error: '未知操作' });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    return sendJson(res, 405, { error: 'Method Not Allowed' });
  };
}
