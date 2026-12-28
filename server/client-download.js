/**
 * 手机客户端下载页与安装包分发（局域网 HTTP，默认端口 8080）。
 *
 * 电脑端配对二维码可编码为：http://<局域网IP>:<端口>/dl?c=CJ1:<id>@<ip>
 * 手机相机扫码 → 浏览器打开下载页 → 下载匹配系统的客户端（APK / HAP）→ 页面显示配对码，
 * 安装后一键复制到客户端「粘贴配对码」；新版客户端直接用 App 内扫码同一张二维码也可识别。
 *
 * 仅提供固定路由，不读取任意文件；由 server/index.js 在主 HTTPS 服务之外单独启动，
 * 避免手机首次访问时因未安装平台 CA 而被 HTTPS 证书警告拦截。
 */
import { createServer } from 'node:http';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const PAIR_CODE = /^CJ1:([0-9a-f]{24})@((?:\d{1,3}\.){3}\d{1,3})$/i;

/** 下载服务端口：PYEXAM_DOWNLOAD_PORT 可取 1–65535，否则默认 8080。 */
export function resolveDownloadPort() {
  const raw = Number(process.env.PYEXAM_DOWNLOAD_PORT);
  return Number.isInteger(raw) && raw > 0 && raw < 65536 ? raw : 8080;
}

function isPrivateIpv4(ip) {
  const parts = String(ip || '').split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a === 127;
}

/** 解析配对码（CJ1:<24位标识>@<局域网IPv4>）；格式或地址不合法返回 null。 */
export function parsePairCode(value) {
  const match = PAIR_CODE.exec(String(value || '').trim());
  if (!match || !isPrivateIpv4(match[2])) return null;
  const id = match[1].toLowerCase();
  return { code: 'CJ1:' + id + '@' + match[2], id, ip: match[2] };
}

function readTextFile(file) {
  try { return readFileSync(file, 'utf8'); } catch { return ''; }
}

function packageInfo(file, version) {
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size <= 0) return null;
    return { file, size: stat.size, version: String(version || ''), mtime: stat.mtimeMs };
  } catch { return null; }
}

/** 读取 Android APK 与鸿蒙 HAP 安装包（存在时附带版本号与大小）。 */
export function clientPackages(root) {
  const androidFile = path.join(root, 'mobile', 'android', 'build', 'CodeJudge-debug.apk');
  const androidBuild = readTextFile(path.join(root, 'mobile', 'android', 'build-debug.ps1'));
  const androidVersion = (/--version-name\s+([0-9][\w.-]*)/.exec(androidBuild) || [])[1] || '';
  const harmonyFile = path.join(root, 'mobile', 'harmony', 'entry', 'build', 'default', 'outputs', 'default', 'entry-default-signed.hap');
  const harmonyApp = readTextFile(path.join(root, 'mobile', 'harmony', 'AppScope', 'app.json5'));
  const harmonyVersion = (/"versionName"\s*:\s*"([^"]+)"/.exec(harmonyApp) || [])[1] || '';
  return {
    android: packageInfo(androidFile, androidVersion),
    harmony: packageInfo(harmonyFile, harmonyVersion),
  };
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

const PAGE_STYLE = `
:root{color-scheme:dark;--bg:#0b1220;--card:#13213a;--soft:#182a45;--line:#293d5c;--text:#eef4ff;--dim:#b3c6e0;--faint:#7e95b5;--brand:#7cb4ff;--brand2:#4f93ff;--ink:#081b35;--ok:#6fe0b4;--okbg:#11352b;--warn:#ffd38a;--warnbg:#3a2d12}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%}
body{background:radial-gradient(900px 420px at 85% -10%,rgba(79,147,255,.20),transparent 62%),var(--bg);color:var(--text);font:15px/1.6 "Microsoft YaHei UI","PingFang SC","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.wrap{max-width:560px;margin:0 auto;padding:24px 16px 34px;display:grid;gap:14px}
.hero{display:flex;align-items:center;gap:12px;padding:4px 2px}
.logo{width:50px;height:50px;border-radius:15px;background:linear-gradient(145deg,#4f93ff,#1f63d8);color:#fff;font:800 19px/50px "Segoe UI",system-ui,sans-serif;text-align:center;letter-spacing:.02em;box-shadow:0 10px 26px rgba(31,99,216,.38)}
.eyebrow{margin:0;font-size:10px;letter-spacing:.18em;color:var(--brand);font-weight:700}
h1{margin:0;font-size:21px;line-height:1.3}
.sub{margin:2px 0 0;font-size:12.5px;color:var(--faint)}
.card{padding:16px 16px 15px;border-radius:16px;background:var(--card);border:1px solid var(--line);box-shadow:0 16px 40px rgba(0,0,0,.28)}
.card h2{margin:0;font-size:16px}
.step{display:flex;align-items:center;gap:9px;margin-bottom:12px}
.num{width:24px;height:24px;border-radius:50%;background:linear-gradient(180deg,var(--brand),var(--brand2));color:var(--ink);font-weight:800;font-size:12px;display:grid;place-items:center;flex:0 0 auto}
.pair-ok,.pair-warn{display:flex;gap:10px;align-items:flex-start;padding:11px 13px;border-radius:13px;border:1px solid var(--line);background:var(--soft);font-size:13px}
.pair-ok{border-color:color-mix(in srgb,var(--ok) 40%,var(--line));background:var(--okbg)}
.pair-ok strong{color:var(--ok)}
.pair-warn{border-color:color-mix(in srgb,var(--warn) 40%,var(--line));background:var(--warnbg)}
.pair-warn strong{color:var(--warn)}
.pair-ok p,.pair-warn p{margin:2px 0 0;color:var(--dim);font-size:12.5px;overflow-wrap:anywhere}
.dot{width:9px;height:9px;border-radius:50%;background:var(--ok);margin-top:6px;flex:0 0 auto;box-shadow:0 0 0 4px rgba(111,224,180,.18)}
.downloads{display:grid;gap:9px}
.dl{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px 14px;border-radius:13px;border:1px solid var(--line);background:var(--soft);color:var(--text);text-decoration:none;font-weight:700;font-size:14.5px;transition:border-color .15s,transform .08s}
.dl:active{transform:translateY(1px)}
.dl.primary{background:linear-gradient(180deg,var(--brand),var(--brand2));border-color:transparent;color:var(--ink)}
.dl-title{display:inline-flex;align-items:center;gap:7px}
.dl em{font-style:normal;font-size:10.5px;font-weight:700;padding:1px 7px;border-radius:999px;background:rgba(8,27,53,.16);color:var(--ink)}
.dl-meta{font-size:11.5px;font-weight:500;opacity:.82;text-align:right}
.missing{padding:11px 12px;border-radius:11px;border:1px dashed var(--line);color:var(--faint);font-size:12.5px}
.hint{margin:10px 0 0;font-size:12px;line-height:1.65;color:var(--faint)}
.hint code,.pairbox code,code{font-family:"Cascadia Mono",Consolas,monospace}
.hint code{padding:1px 5px;border-radius:5px;background:var(--soft);color:var(--dim);overflow-wrap:anywhere}
.pairbox{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 11px;border-radius:12px;border:1px solid var(--line);background:var(--soft);margin-bottom:11px}
.pairbox .label{display:block;font-size:11px;color:var(--faint);margin-bottom:2px}
.pairbox code{display:block;font-size:12.5px;font-weight:600;color:var(--text);overflow-wrap:anywhere;word-break:break-all}
.pairbox button{flex:0 0 auto;padding:9px 12px;border-radius:9px;border:0;background:linear-gradient(180deg,var(--brand),var(--brand2));color:var(--ink);font-weight:700;font-size:12.5px;cursor:pointer}
.steps{margin:0;padding-left:20px;display:grid;gap:6px;font-size:13.5px;color:var(--dim)}
.steps strong{color:var(--text)}
.card.small h2{font-size:14px;margin-bottom:6px}
.card.small ul{margin:0;padding-left:18px;display:grid;gap:4px;font-size:12.5px;color:var(--faint)}
footer{text-align:center;font-size:11.5px;color:var(--faint);padding:4px 0 0}
@media (max-width:380px){.dl{flex-direction:column;align-items:flex-start}.dl-meta{text-align:left}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;

function downloadButton(pkg, kind, primary) {
  const isApk = kind === 'android';
  if (!pkg) {
    const label = isApk ? 'Android 客户端' : '鸿蒙客户端';
    return `<div class="missing">暂未找到${label}安装包，请先在电脑端完成客户端构建。</div>`;
  }
  const name = isApk ? '下载 Android 客户端' : '下载鸿蒙客户端';
  const meta = `${isApk ? 'APK' : 'HAP'}${pkg.version ? ' · v' + escapeHtml(pkg.version) : ''} · ${formatBytes(pkg.size)}`;
  return `<a class="dl${primary ? ' primary' : ''}" href="/dl/client.${isApk ? 'apk' : 'hap'}" download><span class="dl-title">${name}${primary ? '<em>推荐</em>' : ''}</span><span class="dl-meta">${meta}</span></a>`;
}

/** 渲染手机下载页（纯字符串，便于测试）。 */
export function renderDownloadPage({ pair, packages = {}, userAgent = '' } = {}) {
  const ua = String(userAgent || '');
  const harmonyPreferred = /HarmonyOS|ArkWeb|OpenHarmony/i.test(ua);
  const hasAndroid = !!packages.android;
  const hasHarmony = !!packages.harmony;
  const androidPrimary = hasAndroid && (!hasHarmony || !harmonyPreferred);
  const harmonyPrimary = hasHarmony && (!hasAndroid || harmonyPreferred);
  const pairBanner = pair
    ? `<section class="pair-ok"><span class="dot"></span><div><strong>已识别服务器配对信息</strong><p>服务器标识 <code>${escapeHtml(pair.id.slice(0, 10))}…${escapeHtml(pair.id.slice(-6))}</code> · 地址 <code>${escapeHtml(pair.ip)}</code></p></div></section>`
    : `<section class="pair-warn"><strong>扫码链接不包含配对码</strong><p>请回到电脑端重新生成二维码后再扫描；也可以安装客户端后手动填写服务器标识与地址。</p></section>`;
  const copyBox = pair
    ? `<div class="pairbox"><div><span class="label">配对码（安装后粘贴到客户端）</span><code id="pair">${escapeHtml(pair.code)}</code></div><button type="button" id="copy">复制配对码</button></div>`
    : '';
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="dark"><title>Code Judge 手机客户端下载</title><style>${PAGE_STYLE}</style></head>
<body><main class="wrap">
<header class="hero"><div class="logo">CJ</div><div><p class="eyebrow">CODE JUDGE</p><h1>手机客户端下载</h1><p class="sub">程序设计判题平台 · 局域网安装与配对</p></div></header>
${pairBanner}
<section class="card"><div class="step"><span class="num">1</span><h2>下载并安装客户端</h2></div>
<div class="downloads">
${downloadButton(packages.android, 'android', androidPrimary)}
${downloadButton(packages.harmony, 'harmony', harmonyPrimary)}
</div>
<p class="hint">按手机系统选择安装包；安装时请允许浏览器「安装未知应用」。安装包直接来自当前电脑上的项目构建产物，不经过外网。</p></section>
<section class="card"><div class="step"><span class="num">2</span><h2>配对并连接</h2></div>
${copyBox}
<ol class="steps"><li>安装完成后打开 <strong>Code Judge</strong> 客户端。</li><li>点击客户端内的 <strong>「粘贴配对码」</strong>${pair ? '（先复制上面的配对码）' : ''}；也可以点击「拍照识别二维码」，再次扫描电脑屏幕上的同一张二维码。</li><li>校验通过后自动打开判题平台，连接全程使用加密 HTTPS。</li></ol>
<p class="hint">手机需与电脑处于同一局域网（同一 Wi-Fi 或热点）。若下载页无法打开，请在电脑上以管理员 PowerShell 运行 <code>tools\\configure-local-dns.ps1 -LanFirewall</code> 放行 TCP 8080，或确认防火墙允许 Node.js 的局域网访问。</p></section>
<section class="card small"><h2>安装后仍无法配对？</h2><ul><li>确认手机与电脑在同一网段，且电脑端本机服务正在运行。</li><li>已安装旧版客户端时，可先更新客户端，或回到电脑端切换「仅配对码」二维码后再用 App 内扫码。</li><li>Android 安装包为调试签名构建，仅用于本平台局域网内分发。</li></ul></section>
<footer>Code Judge · 局域网客户端分发页 · 仅限同一局域网访问</footer>
</main>
<script>(function(){var btn=document.getElementById('copy');if(!btn)return;var code=document.getElementById('pair');btn.addEventListener('click',function(){var text=code.textContent||'';function done(){btn.textContent='已复制';setTimeout(function(){btn.textContent='复制配对码';},1600);}function fallback(){var area=document.createElement('textarea');area.value=text;area.setAttribute('readonly','');area.style.position='fixed';area.style.opacity='0';document.body.appendChild(area);area.select();try{document.execCommand('copy');done();}catch(e){btn.textContent='请长按配对码复制';}area.remove();}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done,fallback);}else{fallback();}});})();</script>
</body></html>`;
}

function servePackage(req, res, pkg, kind, method) {
  const total = pkg.size;
  const isApk = kind === 'android';
  const filename = (isApk
    ? 'CodeJudge-Android' + (pkg.version ? '-v' + pkg.version : '')
    : 'CodeJudge-Harmony' + (pkg.version ? '-v' + pkg.version : '')) + (isApk ? '.apk' : '.hap');
  const headers = {
    'Content-Type': isApk ? 'application/vnd.android.package-archive' : 'application/octet-stream',
    'Content-Disposition': 'attachment; filename="' + filename.replace(/[^A-Za-z0-9._-]/g, '_') + '"',
    'Cache-Control': 'no-store',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
  };
  let start = 0;
  let end = total - 1;
  let status = 200;
  if (req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range).trim());
    if (!match || (match[1] === '' && match[2] === '')) {
      res.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + total });
      res.end();
      return Promise.resolve();
    }
    if (match[1] === '') start = Math.max(0, total - Number(match[2]));
    else start = Number(match[1]);
    if (match[2] !== '') end = Math.min(total - 1, Number(match[2]));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
      res.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + total });
      res.end();
      return Promise.resolve();
    }
    status = 206;
    headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + total;
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(status, headers);
  if (method === 'HEAD') {
    res.end();
    return Promise.resolve();
  }
  return new Promise(resolve => {
    let settled = false;
    const finish = () => { if (!settled) { settled = true; resolve(); } };
    const stream = createReadStream(pkg.file, { start, end });
    stream.on('error', () => { try { res.destroy(); } catch { /* ignore */ } finish(); });
    stream.on('end', finish);
    res.on('close', () => { stream.destroy(); finish(); });
    stream.pipe(res);
  });
}

/** 创建下载请求处理器（/dl 页面、/dl/client.apk、/dl/client.hap）。 */
export function createDownloadHandler({ root, packages } = {}) {
  const base = root || process.cwd();
  const getPackages = typeof packages === 'function' ? packages : () => clientPackages(base);
  return async function handleDownload(req, res) {
    let url;
    try { url = new URL(req.url || '/', 'http://localhost'); } catch { url = new URL('/', 'http://localhost'); }
    const method = req.method || 'GET';
    const text = (status, headers, body) => {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
      res.end(method === 'HEAD' ? undefined : body);
    };
    if (method !== 'GET' && method !== 'HEAD') {
      return text(405, { Allow: 'GET, HEAD' }, 'Method Not Allowed');
    }
    const pathname = url.pathname;
    if (pathname === '/') {
      res.writeHead(302, { Location: '/dl' + url.search, 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    if (pathname === '/dl' || pathname === '/dl/') {
      const pair = parsePairCode(url.searchParams.get('c'));
      const html = renderDownloadPage({ pair, packages: getPackages(), userAgent: req.headers['user-agent'] || '' });
      const body = Buffer.from(html, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'",
      });
      res.end(method === 'HEAD' ? undefined : body);
      return;
    }
    if (pathname === '/dl/client.apk' || pathname === '/dl/client.hap') {
      const kind = pathname.endsWith('.apk') ? 'android' : 'harmony';
      const pkg = getPackages()[kind];
      if (!pkg) return text(404, {}, '客户端安装包尚未构建。');
      return servePackage(req, res, pkg, kind, method);
    }
    // 兼容旧版下载页中的相对链接（/client.apk、/client.hap）跳转到固定下载路由。
    if (pathname === '/client.apk' || pathname === '/client.hap') {
      res.writeHead(302, { Location: '/dl' + pathname + url.search, 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    return text(404, {}, 'Not Found');
  };
}

function listenOnce(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = error => {
      server.removeListener('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

/**
 * 启动局域网 HTTP 下载服务。端口被占用时自动向后尝试相邻端口（最多 maxAttempts 个）。
 * @returns {Promise<{port:number, host:string, server:import('node:http').Server, close:()=>Promise<void>}>}
 */
export async function startDownloadServer({ root, port = resolveDownloadPort(), host = '0.0.0.0', maxAttempts = 12 } = {}) {
  const handler = createDownloadHandler({ root });
  let lastError = null;
  for (let i = 0; i < maxAttempts; i += 1) {
    const candidate = port + i;
    if (candidate > 65535) break;
    const server = createServer((req, res) => {
      Promise.resolve(handler(req, res)).catch(() => {
        try { if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('下载服务暂时不可用'); } catch { /* ignore */ }
      });
    });
    try {
      await listenOnce(server, candidate, host);
      server.on('error', () => { /* 运行期错误不使主服务崩溃 */ });
      return {
        port: candidate,
        host,
        server,
        close: () => new Promise(resolve => {
          try { server.close(() => resolve()); server.closeAllConnections?.(); } catch { resolve(); }
        }),
      };
    } catch (error) {
      lastError = error;
      try { server.close(); } catch { /* ignore */ }
      if (error.code !== 'EADDRINUSE' && error.code !== 'EACCES') throw error;
    }
  }
  throw lastError || new Error('无法找到可用的客户端下载端口');
}
