#!/usr/bin/env python3
"""
构建全国离线建筑轮廓库（OpenStreetMap）：
  1. 解析 Geofabrik china-latest.osm.pbf 中所有带 building 标签的闭合 way；
  2. 将坐标从 WGS-84 转为 GCJ-02（与腾讯 / 高德地图、校区坐标一致），整栋建筑共用一次偏移；
  3. 按离线区县边界（data/building-index/districts/boundaries.json.gz）把建筑归属到省 / 市 / 区县；
  4. 以 z=12 Web 墨卡托瓦片分片输出 gzip JSON（tiles/x/y.json.gz）与 manifest.json。

依赖：python -m pip install osmium
用法：
  python tools/build-building-index.py
  python tools/build-building-index.py --pbf data/building-index/raw/china-latest.osm.pbf --out data/building-index
"""
import argparse
import gzip
import json
import math
import os
import sqlite3
import sys
import time
from pathlib import Path

try:
    import osmium
except ImportError:
    print('缺少 pyosmium：请先执行 python -m pip install osmium', file=sys.stderr)
    sys.exit(1)

METERS_PER_DEG = 111320.0
CHINA_BBOX = (73.0, 18.0, 135.5, 54.0)


# ---------------- 坐标转换（与 server/geo-coords.js 保持一致） ----------------

PI = math.pi
A = 6378245.0
EE = 0.00669342162296594323


def _out_of_china(lat, lng):
    return lng < 72.004 or lng > 137.8347 or lat < 0.8293 or lat > 55.8271


def _tlat(x, y):
    r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    r += (20 * math.sin(6 * x * PI) + 20 * math.sin(2 * x * PI)) * 2 / 3
    r += (20 * math.sin(y * PI) + 40 * math.sin(y / 3 * PI)) * 2 / 3
    r += (160 * math.sin(y / 12 * PI) + 320 * math.sin(y * PI / 30)) * 2 / 3
    return r


def _tlng(x, y):
    r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    r += (20 * math.sin(6 * x * PI) + 20 * math.sin(2 * x * PI)) * 2 / 3
    r += (20 * math.sin(x * PI) + 40 * math.sin(x / 3 * PI)) * 2 / 3
    r += (150 * math.sin(x / 12 * PI) + 300 * math.sin(x / 30 * PI)) * 2 / 3
    return r


def gcj_offset(lat, lng):
    """返回该点 WGS-84 → GCJ-02 的经纬度偏移量（度）。"""
    if _out_of_china(lat, lng):
        return 0.0, 0.0
    dlat = _tlat(lng - 105.0, lat - 35.0)
    dlng = _tlng(lng - 105.0, lat - 35.0)
    radlat = lat / 180.0 * PI
    magic = math.sin(radlat)
    magic = 1 - EE * magic * magic
    sqrtmagic = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((A * (1 - EE)) / (magic * sqrtmagic) * PI)
    dlng = (dlng * 180.0) / (A / sqrtmagic * math.cos(radlat) * PI)
    return dlat, dlng


def tile_xy(lat, lng, zoom):
    n = 2 ** zoom
    x = int((lng + 180.0) / 360.0 * n)
    lat_rad = math.radians(lat)
    y = int((1.0 - math.log(math.tan(lat_rad) + 1.0 / math.cos(lat_rad)) / PI) / 2.0 * n)
    x = max(0, min(n - 1, x))
    y = max(0, min(n - 1, y))
    return x, y


# ---------------- 区县归属索引 ----------------

def point_in_ring(lng, lat, ring):
    """射线法：ring 为 [[lng, lat], ...]，首尾不闭合。"""
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if ((yi > lat) != (yj > lat)) and (lng < (xj - xi) * (lat - yi) / (yj - yi + 1e-18) + xi):
            inside = not inside
        j = i
    return inside


def point_in_polygons(lng, lat, polygons):
    for poly in polygons:
        if not poly:
            continue
        if point_in_ring(lng, lat, poly[0]):
            in_hole = False
            for hole in poly[1:]:
                if point_in_ring(lng, lat, hole):
                    in_hole = True
                    break
            if not in_hole:
                return True
    return False


class DistrictIndex:
    GRID = 0.05

    def __init__(self, boundaries_path, regions_path):
        self.by_code = {}
        self.grid = {}
        self.center_grid = {}
        self.center_keys = set()
        self.centers = []  # (lat, lng, adcode)
        self.loaded_boundaries = 0
        self._load_regions(regions_path)
        self._load_boundaries(boundaries_path)

    def _load_regions(self, regions_path):
        if not regions_path.exists():
            raise FileNotFoundError(f'缺少区县对应表：{regions_path}（请先运行 node tools/fetch-regions.mjs）')
        data = json.loads(regions_path.read_text(encoding='utf-8'))
        self.regions = data
        self.provinces = data.get('counts', {}).get('provinces', 0)
        self.cities = data.get('counts', {}).get('cities', 0)
        self.districts = data.get('counts', {}).get('districts', 0)
        for prov in data.get('provinces', []):
            for city in prov.get('cities', []):
                for dist in city.get('districts', []):
                    code = str(dist.get('adcode') or '')
                    if not code:
                        continue
                    self.by_code[code] = {
                        'adcode': code, 'name': dist.get('name') or '',
                        'province': prov.get('name') or '', 'city': city.get('name') or '',
                        'synthetic_city': bool(city.get('synthetic')),
                    }
                    center = dist.get('center')
                    if isinstance(center, list) and len(center) == 2 and all(isinstance(v, (int, float)) for v in center):
                        lng, lat = float(center[0]), float(center[1])
                        self.centers.append((lat, lng, code))
                        cell = (int(math.floor(lng / 0.25)), int(math.floor(lat / 0.25)))
                        self.center_grid.setdefault(cell, []).append((lat, lng, code))
                        self.center_keys.add(cell)

    def _load_boundaries(self, boundaries_path):
        if not boundaries_path.exists():
            print(f'[index] 未找到区县边界 {boundaries_path}，将仅按中心点归属区县', flush=True)
            return
        with gzip.open(boundaries_path, 'rt', encoding='utf-8') as fh:
            data = json.load(fh)
        grid = self.grid
        g = self.GRID
        for item in data.get('districts', []):
            code = str(item.get('adcode') or '')
            if not code or code not in self.by_code:
                continue
            polygons = item.get('polygons') or []
            bbox = item.get('bbox')
            if not polygons or not bbox or len(bbox) != 4:
                continue
            entry = {'adcode': code, 'polygons': polygons, 'bbox': bbox}
            x0 = int(math.floor(bbox[0] / g))
            x1 = int(math.floor(bbox[2] / g))
            y0 = int(math.floor(bbox[1] / g))
            y1 = int(math.floor(bbox[3] / g))
            # 防止异常巨大 bbox 撑爆网格
            if (x1 - x0 + 1) * (y1 - y0 + 1) > 20000:
                x1 = min(x1, x0 + 140)
                y1 = min(y1, y0 + 140)
            for cx in range(x0, x1 + 1):
                for cy in range(y0, y1 + 1):
                    grid.setdefault((cx, cy), []).append(entry)
            self.loaded_boundaries += 1

    def _by_center(self, lng, lat):
        """边界缺失时的兜底：在 0.25° 网格中向外查找最近区县中心。"""
        gx = int(math.floor(lng / 0.25))
        gy = int(math.floor(lat / 0.25))
        for ring in range(0, 12):
            best = None
            best_d = 1e18
            for cx in range(gx - ring, gx + ring + 1):
                for cy in range(gy - ring, gy + ring + 1):
                    if ring > 0 and abs(cx - gx) != ring and abs(cy - gy) != ring:
                        continue
                    for (clat, clng, code) in self.center_grid.get((cx, cy), ()):
                        d = (clat - lat) ** 2 + ((clng - lng) * 0.9) ** 2
                        if d < best_d:
                            best_d = d
                            best = code
            if best:
                return best
        return ''

    def lookup(self, lng, lat):
        g = self.GRID
        candidates = self.grid.get((int(math.floor(lng / g)), int(math.floor(lat / g))))
        if candidates:
            for entry in candidates:
                bbox = entry['bbox']
                if lng < bbox[0] or lng > bbox[2] or lat < bbox[1] or lat > bbox[3]:
                    continue
                if point_in_polygons(lng, lat, entry['polygons']):
                    return entry['adcode']
        return self._by_center(lng, lat) if self.centers else ''


# ---------------- 几何处理 ----------------

def ring_area_m2(ring):
    """GCJ-02 经纬度环面积（平方米，局部等距投影）。"""
    n = len(ring)
    if n < 3:
        return 0.0
    lat0 = ring[0][1]
    cos = max(0.05, math.cos(math.radians(lat0)))
    s = 0.0
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        px1 = x1 * METERS_PER_DEG * cos
        py1 = y1 * METERS_PER_DEG
        px2 = x2 * METERS_PER_DEG * cos
        py2 = y2 * METERS_PER_DEG
        s += px1 * py2 - px2 * py1
    return abs(s) / 2.0


def _perp_dist(p, a, b):
    dx = b[0] - a[0]
    dy = b[1] - a[1]
    len2 = dx * dx + dy * dy
    if len2 <= 1e-18:
        return math.hypot(p[0] - a[0], p[1] - a[1])
    t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2
    t = max(0.0, min(1.0, t))
    return math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))


def _dp(points, epsilon):
    if len(points) <= 2:
        return list(points)
    max_d = -1.0
    idx = 0
    for i in range(1, len(points) - 1):
        d = _perp_dist(points[i], points[0], points[-1])
        if d > max_d:
            max_d = d
            idx = i
    if max_d <= epsilon:
        return [points[0], points[-1]]
    left = _dp(points[:idx + 1], epsilon)
    right = _dp(points[idx:], epsilon)
    return left[:-1] + right


def simplify_ring(ring, max_vertices):
    if len(ring) <= max_vertices:
        return ring
    closed = list(ring) + [ring[0]]
    eps = 0.000002  # 约 0.2 米
    for _ in range(14):
        simplified = _dp(closed, eps)[:-1]
        if 3 <= len(simplified) <= max_vertices:
            return simplified
        eps *= 1.8
    step = max(1, math.ceil(len(ring) / max_vertices))
    out = ring[::step]
    return out[:max_vertices] if len(out) >= 3 else ring[:max_vertices]


def parse_name(tags):
    for key in ('name', 'name:zh', 'name:zh-Hans', 'official_name', 'addr:housename'):
        val = tags.get(key)
        if val:
            val = ' '.join(str(val).split())
            if val:
                return val[:80]
    return ''


# ---------------- OSM 解析 ----------------

class BuildingCollector(osmium.SimpleHandler):
    def __init__(self, district_index, zoom, min_area, max_vertices, conn, limit=0):
        super().__init__()
        self.district_index = district_index
        self.zoom = zoom
        self.min_area = min_area
        self.max_vertices = max_vertices
        self.conn = conn
        self.limit = limit
        self.batch = []
        self.building_count = 0
        self.ways = 0
        self.skipped = 0
        self.mapped = 0
        self.unmapped = 0
        self.districts_hit = set()
        self.min_lng = 180.0
        self.min_lat = 90.0
        self.max_lng = -180.0
        self.max_lat = -90.0
        self.last_log = time.time()
        self.started = time.time()

    def way(self, w):
        if 'building' not in w.tags:
            return
        bval = (w.tags.get('building') or '').strip().lower()
        if bval == 'no' or bval == 'roof':
            return
        nodes = list(w.nodes)
        n = len(nodes)
        if n < 4 or n > 512:
            self.skipped += 1
            return
        if nodes[0].ref != nodes[-1].ref:
            self.skipped += 1
            return
        self.ways += 1
        if self.limit and self.building_count >= self.limit:
            return
        try:
            raw = [(nd.location.lat, nd.location.lon) for nd in nodes[:-1]]
        except Exception:
            self.skipped += 1
            return
        if not raw:
            return
        # 粗略质心，用于一次性求 GCJ-02 偏移（同一建筑范围内偏移量可视为常数）
        sum_lat = 0.0
        sum_lng = 0.0
        for la, ln in raw:
            sum_lat += la
            sum_lng += ln
        c_lat = sum_lat / len(raw)
        c_lng = sum_lng / len(raw)
        dlat, dlng = gcj_offset(c_lat, c_lng)
        ring = []
        last = None
        for la, ln in raw:
            glat = round(la + dlat, 6)
            glng = round(ln + dlng, 6)
            pt = (glng, glat)
            if pt == last:
                continue
            last = pt
            ring.append(pt)
        if len(ring) < 3:
            return
        # 闭合去重
        if ring[0] == ring[-1]:
            ring.pop()
        if len(ring) < 3:
            return
        area = ring_area_m2(ring)
        if area < self.min_area or area > 5_000_000:
            self.skipped += 1
            return
        if len(ring) > self.max_vertices:
            ring = simplify_ring(ring, self.max_vertices)
        for px, py in ring:
            if px < self.min_lng:
                self.min_lng = px
            if px > self.max_lng:
                self.max_lng = px
            if py < self.min_lat:
                self.min_lat = py
            if py > self.max_lat:
                self.max_lat = py
        # 质心（简单平均）落在哪个瓦片 / 区县
        cx = sum(p[0] for p in ring) / len(ring)
        cy = sum(p[1] for p in ring) / len(ring)
        tile_x, tile_y = tile_xy(cy, cx, self.zoom)
        adcode = self.district_index.lookup(cx, cy)
        if adcode:
            self.mapped += 1
            self.districts_hit.add(adcode)
        else:
            self.unmapped += 1
        name = parse_name(w.tags)
        flat = []
        for lng, lat in ring:
            flat.append(lng)
            flat.append(lat)
        self.batch.append((
            f'{tile_x}/{tile_y}', int(w.id), name, adcode, round(area),
            json.dumps(flat, separators=(',', ':')),
        ))
        self.building_count += 1
        if len(self.batch) >= 4000:
            self.flush()
        if time.time() - self.last_log > 15:
            self.last_log = time.time()
            print(f'[index] 已解析 {self.ways:,} 条建筑 way，保留 {self.building_count:,} 栋，跳过 {self.skipped:,}（{time.time() - self.started:.0f}s）', flush=True)

    def flush(self):
        if not self.batch:
            return
        self.conn.executemany(
            'INSERT INTO staging (tile, osm_id, name, adcode, area, coords) VALUES (?, ?, ?, ?, ?, ?)',
            self.batch,
        )
        self.conn.commit()
        self.batch.clear()


# ---------------- 主流程 ----------------

def main():
    parser = argparse.ArgumentParser(description='构建全国离线建筑轮廓库（OpenStreetMap → GCJ-02 瓦片索引）')
    parser.add_argument('--pbf', default='data/building-index/raw/china-latest.osm.pbf')
    parser.add_argument('--out', default='data/building-index')
    parser.add_argument('--districts', default='')
    parser.add_argument('--zoom', type=int, default=12)
    parser.add_argument('--min-area', type=float, default=4.0)
    parser.add_argument('--max-vertices', type=int, default=64)
    parser.add_argument('--limit', type=int, default=0, help='仅处理前 N 栋（调试用）')
    parser.add_argument('--keep-staging', action='store_true')
    args = parser.parse_args()

    root = Path(__file__).resolve().parent.parent
    pbf = Path(args.pbf)
    if not pbf.is_absolute():
        pbf = root / pbf
    out = Path(args.out)
    if not out.is_absolute():
        out = root / out
    districts_dir = Path(args.districts) if args.districts else out / 'districts'
    if not districts_dir.is_absolute():
        districts_dir = root / districts_dir
    if not pbf.exists():
        print(f'[index] 缺少 OSM 数据文件：{pbf}', file=sys.stderr)
        sys.exit(1)

    started = time.time()
    print(f'[index] PBF: {pbf} ({pbf.stat().st_size / 1048576:.0f} MB)', flush=True)
    print('[index] 读取区县对应表与边界…', flush=True)
    di = DistrictIndex(districts_dir / 'boundaries.json.gz', districts_dir / 'regions.json')
    print(f'[index] 区县表：{di.provinces} 省 / {di.cities} 市 / {di.districts} 区县；含边界 {di.loaded_boundaries} 个', flush=True)

    out.mkdir(parents=True, exist_ok=True)
    staging = out / '.build-staging.sqlite'
    for suffix in ('', '-wal', '-shm'):
        p = Path(str(staging) + suffix)
        if p.exists():
            p.unlink()
    conn = sqlite3.connect(str(staging))
    conn.execute('PRAGMA journal_mode=OFF')
    conn.execute('PRAGMA synchronous=OFF')
    conn.execute('PRAGMA temp_store=MEMORY')
    conn.execute('PRAGMA cache_size=-200000')
    conn.execute('CREATE TABLE staging (tile TEXT, osm_id INTEGER, name TEXT, adcode TEXT, area INTEGER, coords TEXT)')

    collector = BuildingCollector(di, args.zoom, args.min_area, args.max_vertices, conn, args.limit)
    print('[index] 解析 PBF 建筑轮廓（WGS-84 → GCJ-02）…', flush=True)
    collector.apply_file(str(pbf), locations=True)
    collector.flush()
    print(f'[index] 解析完成：建筑 way {collector.ways:,} 条，保留 {collector.building_count:,} 栋，跳过 {collector.skipped:,}，区县归属 {collector.mapped:,} / 未归属 {collector.unmapped:,}（{time.time() - started:.0f}s）', flush=True)

    print('[index] 建立瓦片索引…', flush=True)
    conn.execute('CREATE INDEX idx_staging_tile ON staging (tile)')
    conn.commit()

    tiles_dir = out / 'tiles'
    if tiles_dir.exists():
        import shutil
        shutil.rmtree(tiles_dir)
    tiles_dir.mkdir(parents=True, exist_ok=True)

    cur = conn.execute('SELECT tile, osm_id, name, adcode, area, coords FROM staging ORDER BY tile')
    tile_count = 0
    written = 0
    total_gz_bytes = 0
    max_tile_bytes = 0
    cur_tile = None
    bucket = []

    def write_tile(tile_key, rows):
        nonlocal tile_count, written, total_gz_bytes, max_tile_bytes
        x_str, y_str = tile_key.split('/')
        buildings = []
        for osm_id, name, adcode, area, coords in rows:
            buildings.append([osm_id, name, adcode, area, json.loads(coords)])
        body = json.dumps({'v': 1, 'b': buildings}, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        gz = gzip.compress(body, compresslevel=6, mtime=0)
        target_dir = tiles_dir / x_str
        target_dir.mkdir(parents=True, exist_ok=True)
        target = target_dir / f'{y_str}.json.gz'
        tmp = target.with_suffix('.gz.tmp')
        tmp.write_bytes(gz)
        os.replace(tmp, target)
        tile_count += 1
        written += len(buildings)
        total_gz_bytes += len(gz)
        if len(gz) > max_tile_bytes:
            max_tile_bytes = len(gz)
        if tile_count % 500 == 0:
            print(f'[index] 已写瓦片 {tile_count:,} 个 / 建筑 {written:,} 栋 / {total_gz_bytes / 1048576:.1f} MB', flush=True)

    for row in cur:
        tile = row[0]
        if cur_tile is None:
            cur_tile = tile
        if tile != cur_tile:
            write_tile(cur_tile, bucket)
            bucket = []
            cur_tile = tile
        bucket.append(row[1:])
    if bucket:
        write_tile(cur_tile, bucket)
    conn.close()
    if not args.keep_staging:
        for suffix in ('', '-wal', '-shm'):
            p = Path(str(staging) + suffix)
            if p.exists():
                p.unlink()

    manifest = {
        'version': 1,
        'format': f'tiles-z{args.zoom}-json-gz',
        'generatedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'elapsedSeconds': round(time.time() - started, 1),
        'tileZoom': args.zoom,
        'tileCount': tile_count,
        'buildingCount': written,
        'compressedBytes': total_gz_bytes,
        'maxTileBytes': max_tile_bytes,
        'minAreaM2': args.min_area,
        'maxVertices': args.max_vertices,
        'bounds': [
            round(collector.min_lng, 4) if collector.min_lng < 180 else 73.0,
            round(collector.min_lat, 4) if collector.min_lat < 90 else 18.0,
            round(collector.max_lng, 4) if collector.max_lng > -180 else 135.0,
            round(collector.max_lat, 4) if collector.max_lat > -90 else 54.0,
        ],
        'source': {
            'name': 'OpenStreetMap（Geofabrik china-latest.osm.pbf）',
            'license': 'ODbL 1.0 © OpenStreetMap contributors',
            'pbf': pbf.name,
            'pbfSizeBytes': pbf.stat().st_size,
            'pbfModifiedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(pbf.stat().st_mtime)),
        },
        'districts': {
            'source': '高德行政区划 API + DataV GeoAtlas（GCJ-02）',
            'provinces': di.provinces,
            'cities': di.cities,
            'districts': di.districts,
            'boundaryDistricts': di.loaded_boundaries,
            'districtsWithBuildings': len(collector.districts_hit),
            'mappedBuildings': collector.mapped,
            'unmappedBuildings': collector.unmapped,
        },
    }
    manifest_path = out / 'manifest.json'
    tmpm = out / 'manifest.json.tmp'
    tmpm.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
    os.replace(tmpm, manifest_path)
    print(f'[index] 完成：{written:,} 栋建筑 / {tile_count:,} 个瓦片 / 压缩后 {total_gz_bytes / 1048576:.1f} MB，耗时 {time.time() - started:.0f}s', flush=True)
    print(f'[index] manifest: {manifest_path}', flush=True)


if __name__ == '__main__':
    main()
