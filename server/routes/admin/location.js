/**
 * 后台 · 校区位置与天气（腾讯位置服务）。
 *
 *   GET  /api/admin/location[?refresh=1]  当前位置、天气与静态地图
 *   POST /api/admin/location              { action: 'save' | 'clear', name?, region?, address? }
 */
export function createAdminLocationRoutes($ctx) {
  const { sendJson, readBody, audit } = $ctx;
  return async function adminLocationRoutes(req, res, url, parts, route, method, action) {
    if (action !== 'location') return;

    const mod = await import('../../campus-location.js');

    if (method === 'GET') {
      try {
        const refresh = url.searchParams.get('refresh') === '1';
        return sendJson(res, 200, await mod.campusStatus({ withMap: true, refreshWeather: refresh }));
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
          audit(req, 'location.campus.save', loc.name || loc.address || '', loc.address || '');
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
