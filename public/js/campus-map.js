/**
 * 校区交互地图（轻量瓦片地图渲染器，无第三方依赖）。
 *
 * 功能：
 *   · 拖拽移动（鼠标 / 触摸）、滚轮缩放、双击放大、双指捏合、键盘方向键与 +/-；
 *   · 缩放按钮（放大 / 缩小 / 回到校区）与缩放上下限；
 *   · 边界形状：圆形（允许 / 警告 / 直接交卷三个范围圈）、矩形、多边形、建筑物轮廓；
 *     非圆形边界的警告 / 直接交卷范围按「超出边界距离」外扩绘制；
 *   · 编辑：地图选点（设置起始点 / 圆心）、绘制多边形 / 建筑物顶点、拖动顶点；
 *   · 比例尺、图例、署名与瓦片加载失败提示（可重试，并可回退到静态预览图）。
 *
 * 瓦片由服务端 `/api/admin/location/tile/:z/:x/:y` 代理腾讯地图（标准 XYZ 坐标），
 * 前端拿 Blob 后生成本地 object URL 并做 LRU 缓存，避免把令牌暴露在图片 URL 中。
 */
import { adminLocationSnapshot, adminLocationTile } from './api.js';

const TILE = 256;
const MIN_ZOOM = 4;
const MAX_ZOOM = 18;
const MAX_TILE_ERRORS = 5;
const TILE_URL_LIMIT = 800;
const DRAG_THRESHOLD = 3;
/* 视野静止后请求服务端 2 倍高清快照替换 256 瓦片（低倍率与大尺寸下更清晰） */
const SNAPSHOT_IDLE_MS = 240;
const SNAPSHOT_CACHE_LIMIT = 10;
const METERS_PER_DEG = 111320;
const BOUNDARY_LABELS = { circle: '圆形', rectangle: '矩形', polygon: '多边形', building: '建筑物' };

const NS = 'http://www.w3.org/2000/svg';
const tileUrls = new Map(); // `${z}/${x}/${y}` -> object URL
const tileTasks = new Map(); // key -> Promise<string|null>
const snapshotUrls = new Map(); // 视野参数 -> object URL

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const num = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

function fmtMeters(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n >= 1000 ? (Math.round(n / 100) / 10) + ' 公里' : Math.round(n) + ' 米';
}

function normalizeCenter(point) {
  const lng = ((point.lng + 540) % 360) - 180;
  return { lat: clamp(point.lat, -85, 85), lng };
}

function project(lat, lng, zoom) {
  const world = TILE * (2 ** zoom);
  const x = (lng + 180) / 360 * world;
  const sin = Math.sin(clamp(lat, -85, 85) * Math.PI / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world;
  return { x, y };
}

function unproject(x, y, zoom) {
  const world = TILE * (2 ** zoom);
  const lng = x / world * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / world))) * 180 / Math.PI;
  return { lat, lng };
}

function metersPerPixel(lat, zoom) {
  return 156543.03392 * Math.cos(lat * Math.PI / 180) / (2 ** zoom);
}

/** 本地平面两点距离（米），用于视野适配与范围估算。 */
function metersBetween(a, b) {
  const cos = Math.max(0.05, Math.cos((Number(a.lat) + Number(b.lat)) / 2 * Math.PI / 180));
  const dx = (Number(b.lng) - Number(a.lng)) * METERS_PER_DEG * cos;
  const dy = (Number(b.lat) - Number(a.lat)) * METERS_PER_DEG;
  return Math.hypot(dx, dy);
}

/**
 * 生成矩形四个角点（以 lat,lng 为中心，宽 widthM、深 depthM，顺时针旋转 rotationDeg 度）。
 * 与服务端 campus-location.js 的 rectangleVertices 保持一致。
 */
export function rectangleVertices(lat, lng, widthM, depthM, rotationDeg = 0) {
  const centerLat = Number(lat);
  const centerLng = Number(lng);
  const w = Number(widthM);
  const d = Number(depthM);
  if (![centerLat, centerLng, w, d].every(Number.isFinite) || w <= 0 || d <= 0) return [];
  const angle = (Number(rotationDeg) || 0) * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const lngFactor = METERS_PER_DEG * Math.max(0.05, Math.cos(centerLat * Math.PI / 180));
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, y]) => ({
    lat: centerLat + (x * sin + y * cos) / METERS_PER_DEG,
    lng: centerLng + (x * cos - y * sin) / lngFactor,
  }));
}

/** 多边形面积（平方米）。 */
export function polygonAreaM2(vertices, refLat = 0, refLng = 0) {
  if (!Array.isArray(vertices) || vertices.length < 3) return 0;
  const lat0 = Number.isFinite(Number(refLat)) && refLat ? Number(refLat) : Number(vertices[0].lat);
  const lng0 = Number.isFinite(Number(refLng)) && refLng ? Number(refLng) : Number(vertices[0].lng);
  const cos = Math.max(0.05, Math.cos(lat0 * Math.PI / 180));
  const pts = vertices.map(v => [
    (Number(v.lng) - lng0) * METERS_PER_DEG * cos,
    (Number(v.lat) - lat0) * METERS_PER_DEG,
  ]);
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.round(Math.abs(sum) / 2);
}

function normalizeVertices(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const lat = Number(Array.isArray(item) ? item[0] : item?.lat);
    const lng = Number(Array.isArray(item) ? item[1] : item?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    out.push({ lat, lng });
  }
  return out;
}

/** 取瓦片 object URL（带内存缓存与并发去重）；失败返回 null，下次调用可重试。 */
function getTileUrl(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (tileUrls.has(key)) {
    const url = tileUrls.get(key);
    tileUrls.delete(key);
    tileUrls.set(key, url);
    return Promise.resolve(url);
  }
  if (tileTasks.has(key)) return tileTasks.get(key);
  const task = adminLocationTile(z, x, y)
    .then(blob => {
      const url = URL.createObjectURL(blob);
      tileUrls.set(key, url);
      while (tileUrls.size > TILE_URL_LIMIT) {
        const oldest = tileUrls.keys().next().value;
        URL.revokeObjectURL(tileUrls.get(oldest));
        tileUrls.delete(oldest);
      }
      return url;
    })
    .catch(() => null)
    .finally(() => { tileTasks.delete(key); });
  tileTasks.set(key, task);
  return task;
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  return el;
}

function scaleBarFor(mpp) {
  const candidates = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000];
  let pick = candidates[0];
  for (const distance of candidates) {
    const px = distance / mpp;
    if (px >= 48 && px <= 120) { pick = distance; break; }
    if (px < 48) pick = distance;
  }
  return { meters: pick, px: Math.max(20, Math.round(pick / mpp)) };
}

function polygonPath(points) {
  if (!points.length) return '';
  return points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') + ' Z';
}

function signedArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/** 把屏幕坐标多边形沿法线外扩 offsetPx 像素（正值向外），用于绘制警告 / 交卷缓冲边界。 */
function offsetPolygon(points, offsetPx) {
  const n = points.length;
  if (n < 3 || Math.abs(offsetPx) < 0.01) return points.map(p => ({ ...p }));
  const area = signedArea(points);
  const normals = [];
  for (let i = 0; i < n; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    /* 屏幕坐标 y 向下：面积 > 0 时外法线为 (dy, -dx)，否则相反 */
    const sign = area > 0 ? 1 : -1;
    normals.push({ x: sign * dy / len, y: sign * -dx / len });
  }
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const n1 = normals[(i - 1 + n) % n];
    const n2 = normals[i];
    let bx = n1.x + n2.x;
    let by = n1.y + n2.y;
    const blen = Math.hypot(bx, by);
    if (blen < 0.08) {
      bx = n2.x;
      by = n2.y;
    } else {
      bx /= blen;
      by /= blen;
    }
    const dot = Math.max(0.35, bx * n2.x + by * n2.y);
    const scale = offsetPx / dot;
    out.push({ x: points[i].x + bx * scale, y: points[i].y + by * scale });
  }
  return out;
}

/**
 * 在指定容器内创建交互地图。
 *
 * @param {HTMLElement} container 容器（会被清空并填充地图 DOM）
 * @param {object} options {
 *   lat, lng, boundaryType, vertices, radiusM, warnM, submitM, name, fallbackImage,
 *   editable, onZoomChange, onPickPoint, onAddVertex, onVerticesChange, onCancelMode
 * }
 * @returns {{
 *   update(data:object):void, reset():void, zoomIn():void, zoomOut():void, destroy():void,
 *   setPickMode(on:boolean):void, setDrawMode(on:boolean):void, setEditMode(mode:string):void,
 *   mode():string, state():object
 * }}
 */
export function createCampusMap(container, options = {}) {
  if (!container) throw new Error('缺少地图容器');

  let data = {
    lat: num(options.lat, 0),
    lng: num(options.lng, 0),
    boundaryType: BOUNDARY_LABELS[options.boundaryType] ? options.boundaryType : 'circle',
    vertices: normalizeVertices(options.vertices),
    radiusM: Math.max(0, num(options.radiusM, 0)),
    warnM: Math.max(0, num(options.warnM, 0)),
    submitM: Math.max(0, num(options.submitM, 0)),
    widthM: Math.max(0, num(options.widthM, 0)),
    depthM: Math.max(0, num(options.depthM, 0)),
    rotation: num(options.rotation, 0),
    buildingName: String(options.buildingName || ''),
    name: String(options.name || '校区'),
    fallbackImage: typeof options.fallbackImage === 'string' ? options.fallbackImage : '',
  };
  const editable = options.editable !== false
    && (typeof options.onPickPoint === 'function' || typeof options.onAddVertex === 'function');

  let center = normalizeCenter({ lat: data.lat, lng: data.lng });
  let zoom = 16;
  let width = 0;
  let height = 0;
  let fitted = false;
  let destroyed = false;
  let tileErrorCount = 0;
  let tileFailureShown = false;
  let wheelAccum = 0;
  let frame = 0;
  let snapshotTimer = 0;
  let snapshotAbort = null;
  let snapshotSeq = 0;
  let pickMode = false;
  let drawMode = false;
  let vertexDrag = null;

  const pointers = new Map();
  let drag = null;
  let pinch = null;

  /* -------- DOM -------- */
  container.classList.add('campus-map-live');
  const stage = document.createElement('div');
  stage.className = 'cm-stage';
  stage.tabIndex = 0;
  stage.setAttribute('role', 'application');
  stage.setAttribute('aria-label', `${data.name} 交互地图：可拖拽移动、滚轮缩放，已标出校区边界与允许、警告、直接交卷范围`);

  const surface = document.createElement('div');
  surface.className = 'cm-surface';

  let fallbackImg = null;
  if (data.fallbackImage) {
    fallbackImg = document.createElement('img');
    fallbackImg.className = 'cm-fallback';
    fallbackImg.alt = '';
    fallbackImg.draggable = false;
    fallbackImg.src = data.fallbackImage;
    surface.append(fallbackImg);
  }

  const tilesLayer = document.createElement('div');
  tilesLayer.className = 'cm-tiles';
  const snapshotImg = document.createElement('img');
  snapshotImg.className = 'cm-snapshot';
  snapshotImg.alt = '';
  snapshotImg.draggable = false;
  snapshotImg.setAttribute('aria-hidden', 'true');
  const overlay = svgEl('svg', { class: 'cm-overlay', 'aria-hidden': 'true' });
  surface.append(tilesLayer, snapshotImg, overlay);

  const toolbar = document.createElement('div');
  toolbar.className = 'cm-toolbar';
  toolbar.setAttribute('role', 'group');
  toolbar.setAttribute('aria-label', '地图缩放与视角');
  toolbar.innerHTML =
    '<button type="button" class="cm-btn" data-cm="in" title="放大" aria-label="放大地图">'
    + '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>'
    + '<button type="button" class="cm-btn" data-cm="out" title="缩小" aria-label="缩小地图">'
    + '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>'
    + '<button type="button" class="cm-btn" data-cm="reset" title="回到校区" aria-label="回到校区位置">'
    + '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="4.2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M10 2.6v3M10 14.4v3M2.6 10h3M14.4 10h3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></button>';

  const legend = document.createElement('div');
  legend.className = 'cm-legend';
  legend.setAttribute('aria-label', '范围图例');

  const scale = document.createElement('div');
  scale.className = 'cm-scale';
  scale.innerHTML = '<i></i><span></span>';

  const attrib = document.createElement('div');
  attrib.className = 'cm-attrib';
  attrib.textContent = '© 腾讯地图';

  const notice = document.createElement('div');
  notice.className = 'cm-notice';
  notice.hidden = true;
  notice.innerHTML = '<span>地图瓦片加载失败，已显示静态预览。</span><button type="button" class="cm-retry" data-cm="retry">重试</button>';

  const editHint = document.createElement('div');
  editHint.className = 'cm-edit-hint';
  editHint.hidden = true;

  stage.append(surface, toolbar, legend, scale, attrib, notice, editHint);
  container.replaceChildren(stage);

  const toolbarButtons = {
    in: toolbar.querySelector('[data-cm="in"]'),
    out: toolbar.querySelector('[data-cm="out"]'),
    reset: toolbar.querySelector('[data-cm="reset"]'),
  };

  function setEditMode(mode) {
    const nextPick = mode === 'point';
    const nextDraw = mode === 'draw' && (data.boundaryType === 'polygon' || data.boundaryType === 'building');
    const changed = pickMode !== nextPick || drawMode !== nextDraw;
    pickMode = nextPick;
    drawMode = nextDraw;
    stage.classList.toggle('is-picking', pickMode);
    stage.classList.toggle('is-drawing', drawMode);
    editHint.hidden = !(pickMode || drawMode);
    editHint.textContent = pickMode
      ? '地图选点中：点击地图设置起始点（Esc 取消）'
      : drawMode ? '绘制边界中：依次点击地图添加顶点，可拖动顶点微调（Esc 结束）' : '';
    if (changed && typeof options.onModeChange === 'function') {
      try { options.onModeChange(pickMode ? 'point' : drawMode ? 'draw' : ''); } catch { /* ignore */ }
    }
  }

  /* -------- 视图计算 -------- */
  function polygonExtentM() {
    if (data.boundaryType === 'circle') {
      return Math.max(data.radiusM, data.warnM, data.submitM, 50);
    }
    let max = 0;
    const anchor = { lat: data.lat, lng: data.lng };
    for (const v of data.vertices) {
      const d = metersBetween(anchor, v);
      if (d > max) max = d;
    }
    /* 非圆形边界：取景包含边界本体与一小段缓冲带（封顶，避免继承的超大警告 / 交卷距离把建筑缩成小点） */
    const buffer = Math.min(Math.max(data.warnM || 0, data.submitM || 0), Math.max(max * 0.9, 60));
    return Math.max((max + buffer) * 1.12, 40);
  }

  function fitZoom() {
    const outer = polygonExtentM();
    const available = Math.max(24, Math.min(width, height) * 0.38);
    let z = MAX_ZOOM;
    while (z > MIN_ZOOM && outer / metersPerPixel(center.lat, z) > available) z -= 1;
    return clamp(z, MIN_ZOOM, MAX_ZOOM);
  }

  function fitView() {
    if (!width || !height) return false;
    center = normalizeCenter({ lat: data.lat, lng: data.lng });
    zoom = fitZoom();
    fitted = true;
    return true;
  }

  function measure() {
    const nextW = Math.max(0, Math.round(stage.clientWidth));
    const nextH = Math.max(0, Math.round(stage.clientHeight));
    if (nextW === width && nextH === height) return false;
    width = nextW;
    height = nextH;
    return true;
  }

  function screenToLatLng(clientX, clientY) {
    const rect = stage.getBoundingClientRect();
    const lx = clamp(clientX - rect.left, 0, width);
    const ly = clamp(clientY - rect.top, 0, height);
    const cw = project(center.lat, center.lng, zoom);
    return unproject(cw.x - width / 2 + lx, cw.y - height / 2 + ly, zoom);
  }

  /* -------- 叠加层：边界、范围、顶点、比例尺、图例 -------- */
  function renderOverlay() {
    if (!width || !height) return;
    const cw = project(center.lat, center.lng, zoom);
    const left = cw.x - width / 2;
    const top = cw.y - height / 2;
    const toScreen = (lat, lng) => {
      const p = project(Number(lat), Number(lng), zoom);
      return { x: p.x - left, y: p.y - top };
    };
    const anchor = toScreen(data.lat, data.lng);
    const mpp = metersPerPixel(center.lat, zoom);
    const px = meters => Math.max(0, Math.min(60000, meters / mpp));
    const polygonMode = data.boundaryType !== 'circle';

    overlay.setAttribute('viewBox', `0 0 ${width} ${height}`);
    overlay.setAttribute('width', String(width));
    overlay.setAttribute('height', String(height));
    overlay.replaceChildren();

    if (!polygonMode) {
      const circles = [
        { key: 'allow', rM: data.radiusM, cls: 'cm-circle cm-circle-allow', label: `允许范围 ${fmtMeters(data.radiusM)}` },
      ];
      if (data.warnM > data.radiusM) {
        circles.push({ key: 'warn', rM: data.warnM, cls: 'cm-circle cm-circle-warn', label: `警告距离 ${fmtMeters(data.warnM)}` });
      }
      if (data.submitM > 0 && data.submitM > data.warnM) {
        circles.push({ key: 'submit', rM: data.submitM, cls: 'cm-circle cm-circle-submit', label: `直接交卷 ${fmtMeters(data.submitM)}` });
      }
      for (const circle of circles) {
        const r = px(circle.rM);
        if (r < 0.5) continue;
        /* 圆心必须绑定校区起始点的屏幕位置；地图平移 / 缩放后随地图一起移动 */
        const el = svgEl('circle', { class: circle.cls, cx: anchor.x.toFixed(1), cy: anchor.y.toFixed(1), r });
        const title = svgEl('title');
        title.textContent = circle.label;
        el.append(title);
        overlay.append(el);
      }
    } else if (data.vertices.length >= 3) {
      const pts = data.vertices.map(v => toScreen(v.lat, v.lng));
      const drawBand = (offsetM, cls, label) => {
        if (offsetM <= 0) return;
        const ring = offsetPolygon(pts, px(offsetM));
        const path = svgEl('path', { class: 'cm-shape ' + cls, d: polygonPath(ring) });
        const title = svgEl('title');
        title.textContent = label;
        path.append(title);
        overlay.append(path);
      };
      if (data.submitM > 0) drawBand(data.submitM, 'cm-shape-submit', `超出边界 ${fmtMeters(data.submitM)} 直接交卷`);
      if (data.warnM > 0) drawBand(data.warnM, 'cm-shape-warn', `超出边界 ${fmtMeters(data.warnM)} 警告`);
      const base = svgEl('path', { class: 'cm-shape cm-shape-allow', d: polygonPath(pts) });
      const baseTitle = svgEl('title');
      baseTitle.textContent = `${BOUNDARY_LABELS[data.boundaryType] || '边界'}内允许范围`;
      base.append(baseTitle);
      overlay.append(base);

      if (data.boundaryType === 'building') {
        const bx = pts.reduce((sum, p) => sum + p.x, 0) / pts.length;
        const by = pts.reduce((sum, p) => sum + p.y, 0) / pts.length;
        const label = svgEl('text', {
          class: 'cm-building-label', x: bx.toFixed(1), y: by.toFixed(1),
          'text-anchor': 'middle', 'dominant-baseline': 'middle',
        });
        label.textContent = data.buildingName ? data.buildingName : '建筑物范围';
        overlay.append(label);
      }

      if (editable && data.vertices.length && (data.boundaryType === 'polygon' || data.boundaryType === 'building')) {
        const handles = svgEl('g', { class: 'cm-vertices' });
        pts.forEach((p, index) => {
          const hit = svgEl('circle', {
            class: 'cm-vertex-hit', cx: p.x.toFixed(1), cy: p.y.toFixed(1), r: 14,
            'data-cm-vertex': index,
          });
          const dot = svgEl('circle', {
            class: 'cm-vertex', cx: p.x.toFixed(1), cy: p.y.toFixed(1), r: 5.5,
            'data-cm-vertex': index,
          });
          handles.append(hit, dot);
        });
        overlay.append(handles);
      }
    }

    const pin = svgEl('g', { class: 'cm-pin', transform: `translate(${anchor.x.toFixed(1)} ${anchor.y.toFixed(1)})` });
    pin.append(
      svgEl('circle', { class: 'cm-pin-halo', r: 13 }),
      svgEl('circle', { class: 'cm-pin-ring', r: 8 }),
      svgEl('circle', { class: 'cm-pin-dot', r: 4.5 }),
    );
    overlay.append(pin);

    const bar = scaleBarFor(mpp);
    const barEl = scale.querySelector('i');
    const barText = scale.querySelector('span');
    if (barEl && barText) {
      barEl.style.width = bar.px + 'px';
      barText.textContent = fmtMeters(bar.meters);
    }

    renderLegend();
    toolbarButtons.in.disabled = zoom >= MAX_ZOOM;
    toolbarButtons.out.disabled = zoom <= MIN_ZOOM;
  }

  function renderLegend() {
    const polygonMode = data.boundaryType !== 'circle';
    const shapeName = BOUNDARY_LABELS[data.boundaryType] || '边界';
    const items = [];
    if (!polygonMode) {
      items.push({ cls: 'is-allow', text: `允许 ${fmtMeters(data.radiusM)}` });
      if (data.warnM > data.radiusM) items.push({ cls: 'is-warn', text: `警告 ${fmtMeters(data.warnM)}` });
      else if (data.warnM > 0 && data.warnM === data.radiusM) items[0].text = `允许/警告 ${fmtMeters(data.radiusM)}`;
      if (data.submitM > 0) items.push({ cls: 'is-submit', text: `交卷 ${fmtMeters(data.submitM)}` });
    } else {
      items.push({ cls: 'is-allow', text: `${shapeName}内允许` });
      items.push({ cls: 'is-warn', text: data.warnM > 0 ? `超出 ${fmtMeters(data.warnM)} 警告` : '超出即警告' });
      if (data.submitM > 0) items.push({ cls: 'is-submit', text: `超出 ${fmtMeters(data.submitM)} 交卷` });
    }
    legend.replaceChildren(...items.map(item => {
      const chip = document.createElement('span');
      chip.className = 'cm-legend-item ' + item.cls;
      const dot = document.createElement('i');
      dot.setAttribute('aria-hidden', 'true');
      const text = document.createElement('span');
      text.textContent = item.text;
      chip.append(dot, text);
      return chip;
    }));
  }

  /* -------- 瓦片渲染 -------- */
  const tileEls = new Map(); // key -> img

  function setTileErrorState(failed) {
    if (failed) {
      tileErrorCount += 1;
      if (tileErrorCount >= MAX_TILE_ERRORS && !tileFailureShown) {
        tileFailureShown = true;
        stage.classList.add('is-fallback', 'has-tile-error');
        notice.hidden = false;
      }
    } else {
      tileErrorCount = 0;
    }
  }

  function renderTiles(left, top) {
    const n = 2 ** zoom;
    const x0 = Math.max(0, Math.floor(left / TILE));
    const x1 = Math.min(n - 1, Math.floor((left + width - 1) / TILE));
    const y0 = Math.max(0, Math.floor(top / TILE));
    const y1 = Math.min(n - 1, Math.floor((top + height - 1) / TILE));
    const wanted = new Set();

    for (let ty = y0; ty <= y1; ty += 1) {
      for (let tx = x0; tx <= x1; tx += 1) {
        const key = `${zoom}/${tx}/${ty}`;
        wanted.add(key);
        let img = tileEls.get(key);
        if (!img) {
          img = document.createElement('img');
          img.className = 'cm-tile';
          img.alt = '';
          img.draggable = false;
          img.decoding = 'async';
          img.style.transform = `translate3d(${Math.round(tx * TILE - left)}px,${Math.round(ty * TILE - top)}px,0)`;
          tilesLayer.append(img);
          tileEls.set(key, img);
          getTileUrl(zoom, tx, ty).then(url => {
            if (destroyed || tileEls.get(key) !== img) return;
            if (!url) {
              img.classList.add('is-error');
              setTileErrorState(true);
              return;
            }
            img.addEventListener('load', () => img.classList.add('is-ready'), { once: true });
            img.src = url;
            setTileErrorState(false);
          });
        } else {
          img.style.transform = `translate3d(${Math.round(tx * TILE - left)}px,${Math.round(ty * TILE - top)}px,0)`;
        }
      }
    }

    for (const [key, img] of tileEls) {
      if (!wanted.has(key)) {
        img.remove();
        tileEls.delete(key);
      }
    }
  }

  function cancelSnapshot() {
    if (snapshotTimer) {
      clearTimeout(snapshotTimer);
      snapshotTimer = 0;
    }
    if (snapshotAbort) {
      snapshotAbort.abort();
      snapshotAbort = null;
    }
    snapshotSeq += 1;
    stage.classList.remove('has-snapshot');
  }

  function scheduleSnapshot() {
    cancelSnapshot();
    const seq = snapshotSeq;
    if (destroyed || !width || !height || !fitted) return;
    snapshotTimer = setTimeout(async () => {
      snapshotTimer = 0;
      if (destroyed || seq !== snapshotSeq) return;
      const lat = center.lat;
      const lng = center.lng;
      const z = zoom;
      const w = width;
      const h = height;
      const key = `${lat.toFixed(5)},${lng.toFixed(5)},${z},${w}x${h}`;
      try {
        let url = snapshotUrls.get(key);
        if (url) {
          snapshotUrls.delete(key);
          snapshotUrls.set(key, url);
        } else {
          const controller = new AbortController();
          snapshotAbort = controller;
          let blob;
          try {
            blob = await adminLocationSnapshot({ lat, lng, zoom: z, width: w, height: h, signal: controller.signal });
          } finally {
            if (snapshotAbort === controller) snapshotAbort = null;
          }
          if (destroyed || seq !== snapshotSeq) return;
          url = URL.createObjectURL(blob);
          snapshotUrls.set(key, url);
          while (snapshotUrls.size > SNAPSHOT_CACHE_LIMIT) {
            const oldest = snapshotUrls.keys().next().value;
            URL.revokeObjectURL(snapshotUrls.get(oldest));
            snapshotUrls.delete(oldest);
          }
        }
        if (destroyed || seq !== snapshotSeq) return;
        if (snapshotImg.src !== url) snapshotImg.src = url;
        try { await snapshotImg.decode(); } catch { /* 等下面按 complete 判断 */ }
        if (destroyed || seq !== snapshotSeq || !snapshotImg.complete || !snapshotImg.naturalWidth) return;
        stage.classList.add('has-snapshot');
      } catch { /* 快照不可用时继续显示瓦片 */ }
    }, SNAPSHOT_IDLE_MS);
  }

  function render() {
    if (destroyed) return;
    measure();
    if (!width || !height) return;
    if (!fitted) fitView();
    const cw = project(center.lat, center.lng, zoom);
    const left = cw.x - width / 2;
    const top = cw.y - height / 2;
    renderTiles(left, top);
    renderOverlay();
    scheduleSnapshot();
    if (typeof options.onZoomChange === 'function') options.onZoomChange(zoom);
  }

  function scheduleRender() {
    if (frame || destroyed) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      render();
    });
  }

  /* -------- 视角操作 -------- */
  function zoomAt(nextZoom, clientX, clientY) {
    const target = clamp(Math.round(nextZoom), MIN_ZOOM, MAX_ZOOM);
    if (target === zoom || !width || !height) return;
    const rect = stage.getBoundingClientRect();
    const lx = clamp(clientX - rect.left, 0, width);
    const ly = clamp(clientY - rect.top, 0, height);
    const cw = project(center.lat, center.lng, zoom);
    const anchor = unproject(cw.x - width / 2 + lx, cw.y - height / 2 + ly, zoom);
    zoom = target;
    const next = project(anchor.lat, anchor.lng, zoom);
    center = normalizeCenter(unproject(next.x - lx + width / 2, next.y - ly + height / 2, zoom));
    render();
  }

  function zoomCenter(step) {
    if (!width || !height) return;
    const rect = stage.getBoundingClientRect();
    zoomAt(zoom + step, rect.left + width / 2, rect.top + height / 2);
  }

  function panPixels(dx, dy) {
    if (!width || !height) return;
    const cw = project(center.lat, center.lng, zoom);
    center = normalizeCenter(unproject(cw.x - dx, cw.y - dy, zoom));
    render();
  }

  function resetView() {
    fitView();
    render();
  }

  /* -------- 鼠标 / 触摸交互 -------- */
  function pointerList() {
    return [...pointers.values()];
  }

  stage.addEventListener('pointerdown', event => {
    if (event.target.closest('.cm-toolbar') || event.target.closest('.cm-notice')) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const vertexEl = event.target.closest?.('[data-cm-vertex]');
    if (vertexEl && editable && (data.boundaryType === 'polygon' || data.boundaryType === 'building')) {
      const index = Number(vertexEl.getAttribute('data-cm-vertex'));
      if (Number.isInteger(index) && index >= 0 && index < data.vertices.length) {
        try { stage.setPointerCapture(event.pointerId); } catch { /* ignore */ }
        vertexDrag = { index, pointerId: event.pointerId, moved: false };
        stage.classList.add('is-dragging');
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        event.preventDefault();
        return;
      }
    }
    try { stage.setPointerCapture(event.pointerId); } catch { /* 旧浏览器忽略 */ }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, dx: 0, dy: 0, moved: false };
      pinch = null;
      stage.classList.add('is-dragging');
    } else if (pointers.size === 2) {
      drag = null;
      const [a, b] = pointerList();
      pinch = {
        dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        cx: (a.x + b.x) / 2,
        cy: (a.y + b.y) / 2,
      };
      surface.style.transform = '';
    }
  });

  stage.addEventListener('pointermove', event => {
    if (vertexDrag && vertexDrag.pointerId === event.pointerId) {
      const next = screenToLatLng(event.clientX, event.clientY);
      if (data.vertices[vertexDrag.index]) {
        const vertices = data.vertices.map((v, i) => (i === vertexDrag.index ? { lat: next.lat, lng: next.lng } : { ...v }));
        data.vertices = vertices;
        vertexDrag.moved = true;
        renderOverlay();
        if (typeof options.onVerticesChange === 'function') {
          try { options.onVerticesChange(vertices.map(v => ({ ...v }))); } catch { /* ignore */ }
        }
      }
      return;
    }
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pinch && pointers.size >= 2) {
      const [a, b] = pointerList();
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      if (Math.abs(midX - pinch.cx) > 0.5 || Math.abs(midY - pinch.cy) > 0.5) {
        const dx = midX - pinch.cx;
        const dy = midY - pinch.cy;
        pinch.cx = midX;
        pinch.cy = midY;
        panPixels(dx, dy);
      }
      const ratio = dist / pinch.dist;
      if (ratio >= 1.35 || ratio <= 0.74) {
        const step = ratio >= 1.35 ? 1 : -1;
        pinch.dist = dist;
        zoomAt(zoom + step, midX, midY);
      }
      return;
    }

    if (!drag || drag.id !== event.pointerId) return;
    drag.dx = event.clientX - drag.startX;
    drag.dy = event.clientY - drag.startY;
    if (Math.abs(drag.dx) + Math.abs(drag.dy) > DRAG_THRESHOLD) {
      if (!drag.moved) stage.classList.remove('has-snapshot');
      drag.moved = true;
    }
    surface.style.transform = `translate3d(${Math.round(drag.dx)}px,${Math.round(drag.dy)}px,0)`;
  });

  function finishPointer(event, cancelled = false) {
    if (vertexDrag && vertexDrag.pointerId === event.pointerId) {
      vertexDrag = null;
      pointers.delete(event.pointerId);
      try { stage.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
      stage.classList.remove('is-dragging');
      scheduleSnapshot();
      return;
    }
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    try { stage.releasePointerCapture(event.pointerId); } catch { /* 忽略 */ }
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) {
      stage.classList.remove('is-dragging');
      const current = drag && drag.id === event.pointerId ? drag : null;
      drag = null;
      surface.style.transform = '';
      if (current && current.moved && !cancelled) {
        if (current.dx || current.dy) panPixels(current.dx, current.dy);
        else scheduleSnapshot();
      } else if (cancelled && !stage.classList.contains('has-snapshot')) {
        scheduleSnapshot();
      } else if (current && !current.moved && !cancelled) {
        /* 未发生拖动：按点击处理（地图选点 / 添加顶点） */
        const point = screenToLatLng(event.clientX, event.clientY);
        if (pickMode && typeof options.onPickPoint === 'function') {
          setEditMode('');
          try { options.onPickPoint({ lat: point.lat, lng: point.lng }); } catch { /* ignore */ }
        } else if (drawMode && data.boundaryType !== 'circle' && typeof options.onAddVertex === 'function') {
          try { options.onAddVertex({ lat: point.lat, lng: point.lng }); } catch { /* ignore */ }
        }
      }
    } else if (pointers.size === 1) {
      const [id, point] = [...pointers.entries()][0];
      drag = { id, startX: point.x, startY: point.y, dx: 0, dy: 0, moved: false };
    }
  }
  stage.addEventListener('pointerup', event => finishPointer(event, false));
  stage.addEventListener('pointercancel', event => finishPointer(event, true));
  stage.addEventListener('lostpointercapture', event => {
    if (vertexDrag && vertexDrag.pointerId === event.pointerId) {
      vertexDrag = null;
      stage.classList.remove('is-dragging');
      return;
    }
    if (pointers.has(event.pointerId)) finishPointer(event, true);
  });

  stage.addEventListener('wheel', event => {
    if (event.target.closest('.cm-toolbar') || event.target.closest('.cm-notice')) return;
    event.preventDefault();
    wheelAccum += event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY;
    if (Math.abs(wheelAccum) < 36) return;
    const step = wheelAccum < 0 ? 1 : -1;
    wheelAccum = 0;
    zoomAt(zoom + step, event.clientX, event.clientY);
  }, { passive: false });

  stage.addEventListener('dblclick', event => {
    if (event.target.closest('.cm-toolbar') || event.target.closest('.cm-notice')) return;
    if (drawMode || pickMode) return;
    event.preventDefault();
    zoomAt(zoom + 1, event.clientX, event.clientY);
  });

  stage.addEventListener('keydown', event => {
    const key = event.key;
    let handled = true;
    if (key === 'Escape') {
      if (pickMode || drawMode) {
        setEditMode('');
        if (typeof options.onCancelMode === 'function') {
          try { options.onCancelMode(); } catch { /* ignore */ }
        }
      } else handled = false;
    } else if (key === '+' || key === '=') zoomCenter(1);
    else if (key === '-' || key === '_') zoomCenter(-1);
    else if (key === '0' || key === 'Home') resetView();
    else if (key === 'ArrowLeft') panPixels(80, 0);
    else if (key === 'ArrowRight') panPixels(-80, 0);
    else if (key === 'ArrowUp') panPixels(0, 80);
    else if (key === 'ArrowDown') panPixels(0, -80);
    else handled = false;
    if (handled) event.preventDefault();
  });

  toolbar.addEventListener('click', event => {
    const button = event.target.closest('[data-cm]');
    if (!button) return;
    const action = button.dataset.cm;
    if (action === 'in') zoomCenter(1);
    else if (action === 'out') zoomCenter(-1);
    else if (action === 'reset') resetView();
  });

  notice.addEventListener('click', event => {
    if (!event.target.closest('[data-cm="retry"]')) return;
    tileErrorCount = 0;
    tileFailureShown = false;
    stage.classList.remove('is-fallback', 'has-tile-error');
    notice.hidden = true;
    for (const [key, img] of tileEls) {
      if (img.classList.contains('is-error')) {
        img.remove();
        tileEls.delete(key);
      }
    }
    render();
  });

  const observer = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => {
      if (measure()) {
        if (!fitted) fitView();
        scheduleRender();
      }
    })
    : null;
  observer?.observe(stage);

  /* -------- 对外控制 -------- */
  function update(next = {}) {
    if (destroyed) return;
    let centerChanged = false;
    let geometryChanged = false;
    if (next.lat !== undefined || next.lng !== undefined) {
      const lat = num(next.lat, data.lat);
      const lng = num(next.lng, data.lng);
      if (lat !== data.lat || lng !== data.lng) centerChanged = true;
      data.lat = lat;
      data.lng = lng;
    }
    if (next.boundaryType !== undefined) {
      const type = BOUNDARY_LABELS[next.boundaryType] ? next.boundaryType : 'circle';
      if (type !== data.boundaryType) {
        data.boundaryType = type;
        geometryChanged = true;
        if (drawMode && type !== 'polygon' && type !== 'building') {
          pickMode = false;
          drawMode = false;
          stage.classList.remove('is-picking', 'is-drawing');
          editHint.hidden = true;
          if (typeof options.onModeChange === 'function') {
            try { options.onModeChange(''); } catch { /* ignore */ }
          }
        }
      }
    }
    if (next.vertices !== undefined) {
      const vertices = normalizeVertices(next.vertices);
      if (JSON.stringify(vertices) !== JSON.stringify(data.vertices)) {
        data.vertices = vertices;
        geometryChanged = true;
      }
    }
    if (next.radiusM !== undefined) {
      const value = Math.max(0, num(next.radiusM, 0));
      if (value !== data.radiusM) { data.radiusM = value; geometryChanged = true; }
    }
    if (next.warnM !== undefined) {
      const value = Math.max(0, num(next.warnM, 0));
      if (value !== data.warnM) { data.warnM = value; geometryChanged = true; }
    }
    if (next.submitM !== undefined) {
      const value = Math.max(0, num(next.submitM, 0));
      if (value !== data.submitM) { data.submitM = value; geometryChanged = true; }
    }
    if (next.widthM !== undefined) data.widthM = Math.max(0, num(next.widthM, 0));
    if (next.depthM !== undefined) data.depthM = Math.max(0, num(next.depthM, 0));
    if (next.rotation !== undefined) data.rotation = num(next.rotation, 0);
    if (next.buildingName !== undefined) {
      const value = String(next.buildingName || '');
      if (value !== data.buildingName) { data.buildingName = value; geometryChanged = true; }
    }
    if (next.name !== undefined) data.name = String(next.name || '校区');
    if (centerChanged) {
      center = normalizeCenter({ lat: data.lat, lng: data.lng });
      fitted = false;
      if (fallbackImg) fallbackImg.src = data.fallbackImage || '';
    }
    if (next.fallbackImage !== undefined) {
      data.fallbackImage = typeof next.fallbackImage === 'string' ? next.fallbackImage : '';
      if (fallbackImg) fallbackImg.src = data.fallbackImage;
    }
    if (centerChanged || next.fit) {
      render();
    } else if (geometryChanged) {
      /* 仅边界 / 范围变化：只重绘叠加层，不重置视角、不重复请求快照 */
      if (width && height) renderOverlay();
    }
  }

  function destroy() {
    if (destroyed) return;
    cancelSnapshot();
    destroyed = true;
    observer?.disconnect();
    if (frame) cancelAnimationFrame(frame);
    for (const img of tileEls.values()) img.remove();
    tileEls.clear();
    container.classList.remove('campus-map-live');
    container.replaceChildren();
  }

  /* 首次同步渲染；容器此时不可见（尺寸为 0）时由 ResizeObserver 补渲染 */
  render();

  return {
    update,
    fit: () => { fitted = false; render(); },
    reset: resetView,
    zoomIn: () => zoomCenter(1),
    zoomOut: () => zoomCenter(-1),
    setPickMode: on => setEditMode(on ? 'point' : ''),
    setDrawMode: on => setEditMode(on ? 'draw' : ''),
    setEditMode,
    mode: () => (pickMode ? 'point' : drawMode ? 'draw' : ''),
    destroy,
    state: () => ({
      lat: center.lat,
      lng: center.lng,
      zoom,
      width,
      height,
      tiles: tileEls.size,
      boundaryType: data.boundaryType,
      vertices: data.vertices.length,
      radii: { radiusM: data.radiusM, warnM: data.warnM, submitM: data.submitM },
    }),
  };
}
