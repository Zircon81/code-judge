/**
 * 坐标系转换：WGS-84（GPS / OpenStreetMap）↔ GCJ-02（腾讯地图 / 高德地图 / 校区坐标）。
 *
 * 中国大陆范围内 GCJ-02 相对 WGS-84 有数百米偏移（深圳约 600 米），
 * 因此从 OpenStreetMap 等 WGS-84 数据源获取建筑轮廓时，必须：
 *   1) 查询前把校区 / 起点 GCJ-02 坐标转换为 WGS-84；
 *   2) 返回的轮廓顶点由 WGS-84 转回 GCJ-02 再用于地图叠加与距离判定。
 */
const PI = Math.PI;
const A = 6378245.0;
const EE = 0.00669342162296594323;

export function outOfChina(lat, lng) {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformLat(x, y) {
  let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  r += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
  r += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
  return r;
}

function transformLng(x, y) {
  let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  r += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
  r += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
  return r;
}

function delta(lat, lng) {
  let dLat = transformLat(lng - 105, lat - 35);
  let dLng = transformLng(lng - 105, lat - 35);
  const radLat = lat / 180 * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180) / ((A * (1 - EE)) / (magic * sqrtMagic) * PI);
  dLng = (dLng * 180) / (A / sqrtMagic * Math.cos(radLat) * PI);
  return { dLat, dLng };
}

/** WGS-84 → GCJ-02（境外原样返回）。 */
export function wgs84ToGcj02(lat, lng) {
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln) || outOfChina(la, ln)) return { lat: la, lng: ln };
  const { dLat, dLng } = delta(la, ln);
  return { lat: la + dLat, lng: ln + dLng };
}

/** GCJ-02 → WGS-84（迭代逼近，精度优于 1e-7 度；境外原样返回）。 */
export function gcj02ToWgs84(lat, lng) {
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln) || outOfChina(la, ln)) return { lat: la, lng: ln };
  let wLat = la;
  let wLng = ln;
  for (let i = 0; i < 6; i += 1) {
    const g = wgs84ToGcj02(wLat, wLng);
    wLat += la - g.lat;
    wLng += ln - g.lng;
  }
  return { lat: wLat, lng: wLng };
}

/** 当前点 WGS-84 → GCJ-02 的经纬度偏移量（用于整栋建筑共用一次计算）。 */
export function wgs84Offset(lat, lng) {
  const g = wgs84ToGcj02(lat, lng);
  return { dLat: g.lat - Number(lat), dLng: g.lng - Number(lng) };
}

/** 两经纬度点球面距离（米，Haversine）。 */
export function haversineMeters(a, b) {
  const lat1 = Number(a.lat) * PI / 180;
  const lat2 = Number(b.lat) * PI / 180;
  const dLat = lat2 - lat1;
  const dLng = (Number(b.lng) - Number(a.lng)) * PI / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}
