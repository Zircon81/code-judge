/**
 * IP 情报与客户端环境检测。
 *
 * 四类能力：
 *   1. 精确地址：IP 归一化、保留/内网/文档网段分类、/24（IPv6 /64）前缀、
 *      内置地理样例 + 自定义情报库（data/security-intel.json）+ 可选在线查询
 *      （ip-api.com，带 24 小时磁盘缓存；测试模式默认关闭，可用 SECURITY_GEO_LOOKUP=0 关闭）。
 *   2. 代理检测：解析 Via / Forwarded / X-Forwarded-For / X-Real-IP 等转发头，
 *      结合直连地址判断透明代理、多级代理链、反向代理；识别 Tor 出口、已知代理/VPN、
 *      云服务/数据中心网段（内置代表性前缀，可在自定义情报库扩充）。
 *   3. 操控检测：基于登录页上报的浏览器信号（navigator.webdriver、自动化框架全局变量、
 *      合成事件、机械节奏、无交互、无头 UA、插件/语言异常）识别脚本操控。
 *   4. 远程检测：虚拟/远程显卡渲染器、远程桌面 UA、扩展屏/投屏、异常屏幕规格、
 *      低硬件规格、无媒体设备等信号；另提供本机远程控制软件/端口扫描（供管理员查看）。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ipLocation as tencentIpLocation, mapStatus as tencentMapStatus } from './tencent-map.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { DATA_DIR, IP_INTEL } from './config.js';
const INTEL_FILE = path.join(DATA_DIR, 'security-intel.json');
const GEO_CACHE_FILE = path.join(DATA_DIR, 'security-geo-cache.json');

/* ---------------- 基础解析 ---------------- */

function normalizeIp(value) {
  let ip = String(value || '').trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  const zone = ip.indexOf('%');
  if (zone > 0) ip = ip.slice(0, zone);
  return ip;
}

function ipv4ToInt(ip) {
  const parts = String(ip).split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    out = (out * 256) + n;
  }
  return out >>> 0;
}

function ipv6ToBigInt(ip) {
  const raw = String(ip);
  if (!raw.includes(':')) return null;
  const halves = raw.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 && missing < 0) return null;
  const groups = halves.length === 2 ? [...head, ...Array(missing).fill('0'), ...tail] : head;
  if (groups.length !== 8) return null;
  let out = 0n;
  for (const group of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
    out = (out << 16n) + BigInt(parseInt(group, 16));
  }
  return out;
}

function parseCidr(cidr) {
  const text = String(cidr || '').trim();
  const slash = text.lastIndexOf('/');
  if (slash <= 0) return null;
  const ip = normalizeIp(text.slice(0, slash));
  const prefix = Number(text.slice(slash + 1));
  if (!Number.isInteger(prefix)) return null;
  if (ip.includes(':')) {
    const base = ipv6ToBigInt(ip);
    if (base === null || prefix < 0 || prefix > 128) return null;
    const shift = 128n - BigInt(prefix);
    return { family: 6, base, prefix, shift, mask: shift === 0n ? (1n << 128n) - 1n : ((1n << 128n) - 1n) ^ ((1n << shift) - 1n) };
  }
  const base = ipv4ToInt(ip);
  if (base === null || prefix < 0 || prefix > 32) return null;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return { family: 4, base, prefix, shift: BigInt(32 - prefix), mask };
}

function cidrContains(parsed, ip) {
  if (!parsed) return false;
  if (parsed.family === 4) {
    if (ip.includes(':')) return false;
    const value = ipv4ToInt(ip);
    if (value === null) return false;
    return ((value & parsed.mask) >>> 0) === ((parsed.base & parsed.mask) >>> 0);
  }
  if (!ip.includes(':')) return false;
  const value = ipv6ToBigInt(ip);
  if (value === null) return false;
  return (value & parsed.mask) === (parsed.base & parsed.mask);
}

/* ---------------- 内置 IP 情报 ---------------- */

/* 保留 / 特殊用途网段（RFC 6890 等），用于精确归类与展示 */
const RESERVED_RANGES = [
  ['0.0.0.0/8', 'reserved', '保留地址（本网络）'],
  ['10.0.0.0/8', 'private', '内网地址（RFC1918）'],
  ['100.64.0.0/10', 'private', '运营商级 NAT（CGNAT）'],
  ['127.0.0.0/8', 'loopback', '本机回环'],
  ['169.254.0.0/16', 'private', '链路本地地址'],
  ['172.16.0.0/12', 'private', '内网地址（RFC1918）'],
  ['192.0.0.0/24', 'reserved', 'IETF 协议保留'],
  ['192.0.2.0/24', 'reserved', '文档示例网段（TEST-NET-1）'],
  ['192.168.0.0/16', 'private', '内网地址（RFC1918）'],
  ['198.18.0.0/15', 'reserved', '基准测试保留段'],
  ['198.51.100.0/24', 'reserved', '文档示例网段（TEST-NET-2）'],
  ['203.0.113.0/24', 'reserved', '文档示例网段（TEST-NET-3）'],
  ['224.0.0.0/4', 'reserved', '组播地址'],
  ['240.0.0.0/4', 'reserved', '保留地址'],
  ['255.255.255.255/32', 'reserved', '广播地址'],
  ['::1/128', 'loopback', '本机回环（IPv6）'],
  ['::/128', 'reserved', '未指定地址'],
  ['fc00::/7', 'private', '内网地址（IPv6 ULA）'],
  ['fe80::/10', 'private', '链路本地地址（IPv6）'],
  ['2001:db8::/32', 'reserved', '文档示例网段（IPv6）'],
  ['ff00::/8', 'reserved', '组播地址（IPv6）'],
];

/*
 * 云服务 / 数据中心 / 代理 / Tor 的代表性网段。
 * 不追求穷尽（完整名单由在线查询或自定义情报库补充），用于离线时给出明确类型判断。
 */
const NETWORK_RANGES = [
  /* Tor 出口节点（示例段，可在 security-intel.json 追加） */
  ['185.220.100.0/22', 'tor', 'Tor 出口节点段'],
  ['185.220.101.0/24', 'tor', 'Tor 出口节点段'],
  ['171.25.193.0/24', 'tor', 'Tor 出口节点段'],
  ['199.87.154.0/24', 'tor', 'Tor 出口节点段'],
  ['195.176.3.0/24', 'tor', 'Tor 出口节点段'],
  ['176.10.99.0/24', 'tor', 'Tor 出口节点段'],
  ['23.129.64.0/24', 'tor', 'Tor 出口节点段'],
  ['193.189.100.0/22', 'tor', 'Tor 出口节点段'],

  /* 已知代理 / VPN 服务（示例段） */
  ['104.28.0.0/16', 'proxy', 'Cloudflare WARP / 代理段'],
  ['172.64.0.0/13', 'proxy', 'Cloudflare 代理段'],
  ['162.158.0.0/15', 'proxy', 'Cloudflare 代理段'],
  ['193.32.126.0/23', 'proxy', 'VPN 服务示例段'],

  /* AWS */
  ['3.5.0.0/16', 'datacenter', 'AWS 云服务'],
  ['3.80.0.0/12', 'datacenter', 'AWS 云服务'],
  ['13.52.0.0/14', 'datacenter', 'AWS 云服务'],
  ['18.136.0.0/13', 'datacenter', 'AWS 云服务'],
  ['34.192.0.0/10', 'datacenter', 'AWS 云服务'],
  ['35.160.0.0/11', 'datacenter', 'AWS 云服务'],
  ['52.0.0.0/10', 'datacenter', 'AWS 云服务'],
  ['54.64.0.0/10', 'datacenter', 'AWS 云服务'],

  /* Google 公共 DNS */
  ['8.8.8.0/24', 'datacenter', 'Google 公共 DNS'],
  ['8.8.4.0/24', 'datacenter', 'Google 公共 DNS'],

  /* Google Cloud */
  ['34.64.0.0/10', 'datacenter', 'Google Cloud'],
  ['35.184.0.0/13', 'datacenter', 'Google Cloud'],
  ['104.196.0.0/14', 'datacenter', 'Google Cloud'],
  ['130.211.0.0/22', 'datacenter', 'Google Cloud'],
  ['142.250.0.0/15', 'datacenter', 'Google 网络'],
  ['172.217.0.0/16', 'datacenter', 'Google 网络'],
  ['216.58.0.0/16', 'datacenter', 'Google 网络'],

  /* Microsoft Azure */
  ['13.64.0.0/11', 'datacenter', 'Microsoft Azure'],
  ['20.0.0.0/8', 'datacenter', 'Microsoft Azure'],
  ['40.64.0.0/10', 'datacenter', 'Microsoft Azure'],
  ['52.224.0.0/11', 'datacenter', 'Microsoft Azure'],
  ['104.40.0.0/13', 'datacenter', 'Microsoft Azure'],
  ['137.116.0.0/15', 'datacenter', 'Microsoft Azure'],
  ['168.61.0.0/16', 'datacenter', 'Microsoft Azure'],

  /* Cloudflare */
  ['1.1.1.0/24', 'datacenter', 'Cloudflare 公共 DNS'],
  ['1.0.0.0/24', 'datacenter', 'Cloudflare 公共 DNS'],
  ['104.16.0.0/13', 'datacenter', 'Cloudflare 边缘节点'],
  ['104.24.0.0/14', 'datacenter', 'Cloudflare 边缘节点'],
  ['173.245.48.0/20', 'datacenter', 'Cloudflare 边缘节点'],
  ['103.21.244.0/22', 'datacenter', 'Cloudflare 边缘节点'],
  ['103.22.200.0/22', 'datacenter', 'Cloudflare 边缘节点'],
  ['103.31.4.0/22', 'datacenter', 'Cloudflare 边缘节点'],
  ['141.101.64.0/18', 'datacenter', 'Cloudflare 边缘节点'],
  ['108.162.192.0/18', 'datacenter', 'Cloudflare 边缘节点'],
  ['190.93.240.0/20', 'datacenter', 'Cloudflare 边缘节点'],
  ['188.114.96.0/20', 'datacenter', 'Cloudflare 边缘节点'],
  ['197.234.240.0/22', 'datacenter', 'Cloudflare 边缘节点'],
  ['198.41.128.0/17', 'datacenter', 'Cloudflare 边缘节点'],
  ['131.0.72.0/22', 'datacenter', 'Cloudflare 边缘节点'],

  /* 阿里云 */
  ['47.52.0.0/14', 'datacenter', '阿里云'],
  ['47.88.0.0/14', 'datacenter', '阿里云'],
  ['47.96.0.0/12', 'datacenter', '阿里云'],
  ['47.100.0.0/14', 'datacenter', '阿里云'],
  ['47.110.0.0/15', 'datacenter', '阿里云'],
  ['47.112.0.0/14', 'datacenter', '阿里云'],
  ['47.74.0.0/15', 'datacenter', '阿里云'],
  ['8.209.0.0/16', 'datacenter', '阿里云'],
  ['120.24.0.0/14', 'datacenter', '阿里云'],
  ['120.76.0.0/14', 'datacenter', '阿里云'],
  ['121.40.0.0/14', 'datacenter', '阿里云'],
  ['139.129.0.0/16', 'datacenter', '阿里云'],
  ['118.31.0.0/16', 'datacenter', '阿里云'],
  ['223.5.5.0/24', 'datacenter', '阿里云公共 DNS'],
  ['223.6.6.0/24', 'datacenter', '阿里云公共 DNS'],

  /* 腾讯云 */
  ['43.128.0.0/12', 'datacenter', '腾讯云'],
  ['43.152.0.0/14', 'datacenter', '腾讯云'],
  ['49.51.0.0/16', 'datacenter', '腾讯云'],
  ['101.32.0.0/12', 'datacenter', '腾讯云'],
  ['119.28.0.0/15', 'datacenter', '腾讯云'],
  ['124.156.0.0/16', 'datacenter', '腾讯云'],
  ['150.109.0.0/16', 'datacenter', '腾讯云'],
  ['162.14.0.0/16', 'datacenter', '腾讯云'],
  ['81.68.0.0/14', 'datacenter', '腾讯云'],

  /* DigitalOcean */
  ['104.131.0.0/16', 'datacenter', 'DigitalOcean'],
  ['134.122.0.0/16', 'datacenter', 'DigitalOcean'],
  ['137.184.0.0/16', 'datacenter', 'DigitalOcean'],
  ['138.197.0.0/16', 'datacenter', 'DigitalOcean'],
  ['142.93.0.0/16', 'datacenter', 'DigitalOcean'],
  ['143.198.0.0/16', 'datacenter', 'DigitalOcean'],
  ['157.230.0.0/16', 'datacenter', 'DigitalOcean'],
  ['159.65.0.0/16', 'datacenter', 'DigitalOcean'],
  ['159.89.0.0/16', 'datacenter', 'DigitalOcean'],
  ['161.35.0.0/16', 'datacenter', 'DigitalOcean'],
  ['164.90.0.0/16', 'datacenter', 'DigitalOcean'],
  ['165.22.0.0/16', 'datacenter', 'DigitalOcean'],
  ['167.71.0.0/16', 'datacenter', 'DigitalOcean'],
  ['174.138.0.0/16', 'datacenter', 'DigitalOcean'],
  ['178.62.0.0/16', 'datacenter', 'DigitalOcean'],
  ['178.128.0.0/16', 'datacenter', 'DigitalOcean'],
  ['188.166.0.0/16', 'datacenter', 'DigitalOcean'],
  ['206.189.0.0/16', 'datacenter', 'DigitalOcean'],

  /* Hetzner */
  ['5.9.0.0/16', 'datacenter', 'Hetzner'],
  ['78.46.0.0/15', 'datacenter', 'Hetzner'],
  ['88.99.0.0/16', 'datacenter', 'Hetzner'],
  ['95.216.0.0/16', 'datacenter', 'Hetzner'],
  ['116.202.0.0/16', 'datacenter', 'Hetzner'],
  ['135.181.0.0/16', 'datacenter', 'Hetzner'],
  ['138.201.0.0/16', 'datacenter', 'Hetzner'],
  ['159.69.0.0/16', 'datacenter', 'Hetzner'],
  ['162.55.0.0/16', 'datacenter', 'Hetzner'],
  ['176.9.0.0/16', 'datacenter', 'Hetzner'],
  ['188.40.0.0/16', 'datacenter', 'Hetzner'],
  ['195.201.0.0/16', 'datacenter', 'Hetzner'],

  /* Vultr */
  ['45.32.0.0/16', 'datacenter', 'Vultr'],
  ['45.63.0.0/16', 'datacenter', 'Vultr'],
  ['45.76.0.0/16', 'datacenter', 'Vultr'],
  ['64.176.0.0/16', 'datacenter', 'Vultr'],
  ['66.42.0.0/16', 'datacenter', 'Vultr'],
  ['78.141.0.0/16', 'datacenter', 'Vultr'],
  ['95.179.0.0/16', 'datacenter', 'Vultr'],
  ['108.61.0.0/16', 'datacenter', 'Vultr'],
  ['136.244.0.0/16', 'datacenter', 'Vultr'],
  ['139.180.0.0/16', 'datacenter', 'Vultr'],
  ['149.28.0.0/16', 'datacenter', 'Vultr'],
  ['155.138.0.0/16', 'datacenter', 'Vultr'],
  ['158.247.0.0/16', 'datacenter', 'Vultr'],
  ['173.199.0.0/16', 'datacenter', 'Vultr'],
  ['192.248.0.0/16', 'datacenter', 'Vultr'],
  ['207.148.0.0/16', 'datacenter', 'Vultr'],
  ['209.250.0.0/16', 'datacenter', 'Vultr'],
  ['217.69.0.0/16', 'datacenter', 'Vultr'],

  /* Oracle Cloud */
  ['129.146.0.0/16', 'datacenter', 'Oracle Cloud'],
  ['130.35.0.0/16', 'datacenter', 'Oracle Cloud'],
  ['132.145.0.0/16', 'datacenter', 'Oracle Cloud'],
  ['138.2.0.0/16', 'datacenter', 'Oracle Cloud'],
  ['140.91.0.0/16', 'datacenter', 'Oracle Cloud'],
  ['141.144.0.0/16', 'datacenter', 'Oracle Cloud'],
  ['144.24.0.0/16', 'datacenter', 'Oracle Cloud'],
  ['150.136.0.0/16', 'datacenter', 'Oracle Cloud'],
  ['152.67.0.0/16', 'datacenter', 'Oracle Cloud'],
  ['158.101.0.0/16', 'datacenter', 'Oracle Cloud'],
  ['168.138.0.0/16', 'datacenter', 'Oracle Cloud'],
  ['192.29.0.0/16', 'datacenter', 'Oracle Cloud'],
  ['193.122.0.0/16', 'datacenter', 'Oracle Cloud'],

  /* Linode / Akamai */
  ['45.33.0.0/16', 'datacenter', 'Linode'],
  ['45.56.0.0/16', 'datacenter', 'Linode'],
  ['45.79.0.0/16', 'datacenter', 'Linode'],
  ['50.116.0.0/16', 'datacenter', 'Linode'],
  ['66.175.0.0/16', 'datacenter', 'Linode'],
  ['69.164.0.0/16', 'datacenter', 'Linode'],
  ['96.126.0.0/16', 'datacenter', 'Linode'],
  ['139.144.0.0/16', 'datacenter', 'Linode'],
  ['139.162.0.0/16', 'datacenter', 'Linode'],
  ['143.42.0.0/16', 'datacenter', 'Linode'],
  ['172.104.0.0/16', 'datacenter', 'Linode'],
  ['173.255.0.0/16', 'datacenter', 'Linode'],
  ['192.155.0.0/16', 'datacenter', 'Linode'],
  ['198.58.0.0/16', 'datacenter', 'Linode'],

  /* OVH */
  ['51.38.0.0/16', 'datacenter', 'OVH'],
  ['51.68.0.0/16', 'datacenter', 'OVH'],
  ['51.75.0.0/16', 'datacenter', 'OVH'],
  ['51.77.0.0/16', 'datacenter', 'OVH'],
  ['51.79.0.0/16', 'datacenter', 'OVH'],
  ['51.83.0.0/16', 'datacenter', 'OVH'],
  ['51.89.0.0/16', 'datacenter', 'OVH'],
  ['51.91.0.0/16', 'datacenter', 'OVH'],
  ['54.36.0.0/16', 'datacenter', 'OVH'],
  ['54.37.0.0/16', 'datacenter', 'OVH'],
  ['54.38.0.0/16', 'datacenter', 'OVH'],
  ['91.121.0.0/16', 'datacenter', 'OVH'],
  ['137.74.0.0/16', 'datacenter', 'OVH'],
  ['139.99.0.0/16', 'datacenter', 'OVH'],
  ['141.94.0.0/16', 'datacenter', 'OVH'],
  ['145.239.0.0/16', 'datacenter', 'OVH'],
  ['147.135.0.0/16', 'datacenter', 'OVH'],
  ['149.56.0.0/16', 'datacenter', 'OVH'],
  ['151.80.0.0/16', 'datacenter', 'OVH'],
  ['158.69.0.0/16', 'datacenter', 'OVH'],
  ['164.132.0.0/16', 'datacenter', 'OVH'],
  ['167.114.0.0/16', 'datacenter', 'OVH'],
  ['178.32.0.0/15', 'datacenter', 'OVH'],
  ['188.165.0.0/16', 'datacenter', 'OVH'],
  ['193.70.0.0/16', 'datacenter', 'OVH'],
  ['198.27.0.0/16', 'datacenter', 'OVH'],
  ['217.182.0.0/16', 'datacenter', 'OVH'],
];

/* 内置地理样例（覆盖常见公共 DNS，作为离线演示；精确城市主要依赖在线查询或自定义情报库） */
const BUILTIN_GEO = [
  { cidr: '8.8.8.0/24', country: 'US', region: 'California', city: 'Mountain View', isp: 'Google LLC', asn: 'AS15169' },
  { cidr: '8.8.4.0/24', country: 'US', region: 'California', city: 'Mountain View', isp: 'Google LLC', asn: 'AS15169' },
  { cidr: '1.1.1.0/24', country: 'AU', region: 'Anycast', city: 'Anycast', isp: 'Cloudflare, Inc.', asn: 'AS13335' },
  { cidr: '114.114.114.0/24', country: 'CN', region: '江苏', city: '南京', isp: '114DNS', asn: 'AS56046' },
  { cidr: '223.5.5.0/24', country: 'CN', region: '浙江', city: '杭州', isp: '阿里云公共DNS', asn: 'AS37963' },
  { cidr: '223.6.6.0/24', country: 'CN', region: '浙江', city: '杭州', isp: '阿里云公共DNS', asn: 'AS37963' },
];

/* 预解析 CIDR 表 */
function compileRanges(list) {
  const out = [];
  for (const item of list) {
    const parsed = parseCidr(item.cidr);
    if (parsed) out.push({ ...item, parsed });
  }
  return out;
}

const compiledReserved = compileRanges(RESERVED_RANGES.map(([cidr, type, label]) => ({ cidr, type, label })));
const compiledNetworks = compileRanges(NETWORK_RANGES.map(([cidr, type, label]) => ({ cidr, type, label, source: 'builtin' })));
const compiledGeo = compileRanges(BUILTIN_GEO.map(item => ({ ...item, source: 'builtin' })));

/* ---------------- 自定义情报库 ---------------- */

let customCache = { loadedAt: 0, mtimeMs: -1, networks: [], geo: [], error: '' };
const CUSTOM_RECHECK_MS = IP_INTEL.customRecheckMs;

function loadCustomIntel() {
  const now = Date.now();
  if (now - customCache.loadedAt < CUSTOM_RECHECK_MS) return customCache;
  customCache.loadedAt = now;
  try {
    if (!existsSync(INTEL_FILE)) {
      customCache = { loadedAt: now, mtimeMs: -1, networks: [], geo: [], error: '' };
      return customCache;
    }
    const info = statSync(INTEL_FILE);
    if (info.mtimeMs === customCache.mtimeMs) return customCache;
    const data = JSON.parse(readFileSync(INTEL_FILE, 'utf8'));
    const networks = [];
    const geo = [];
    if (Array.isArray(data.networks)) {
      for (const item of data.networks.slice(0, 5000)) {
        if (item && typeof item.cidr === 'string') {
          networks.push({ cidr: item.cidr, type: String(item.type || 'proxy'), label: String(item.label || '自定义网段').slice(0, 80), source: 'custom' });
        }
      }
    }
    if (Array.isArray(data.geo)) {
      for (const item of data.geo.slice(0, 5000)) {
        if (item && typeof item.cidr === 'string') {
          geo.push({
            cidr: item.cidr,
            country: String(item.country || '').slice(0, 40),
            region: String(item.region || '').slice(0, 60),
            city: String(item.city || '').slice(0, 60),
            isp: String(item.isp || '').slice(0, 80),
            asn: String(item.asn || '').slice(0, 20),
            source: 'custom',
          });
        }
      }
    }
    customCache = {
      loadedAt: now,
      mtimeMs: info.mtimeMs,
      networks: compileRanges(networks),
      geo: compileRanges(geo),
      error: '',
    };
  } catch (err) {
    customCache = { loadedAt: now, mtimeMs: -1, networks: [], geo: [], error: err.message };
  }
  return customCache;
}

/** 清空自定义情报缓存（测试或管理员更新 security-intel.json 后立即生效）。 */
export function reloadIntel() {
  customCache = { loadedAt: 0, mtimeMs: -1, networks: [], geo: [], error: '' };
}

/* ---------------- 分类与本地情报 ---------------- */

/** 精确归类：回环 / 内网 / 保留 / 公网，并给出 /24（IPv6 /64）前缀。 */
export function classifyIp(value) {
  const ip = normalizeIp(value);
  if (!ip) return { ip: '', kind: 'unknown', prefix: '', label: '' };
  let reservedHit = null;
  for (const item of compiledReserved) {
    if (cidrContains(item.parsed, ip)) { reservedHit = item; break; }
  }
  let kind = 'public';
  let label = '公网地址';
  if (reservedHit) {
    kind = reservedHit.type;
    label = reservedHit.label;
  }
  let prefix = '';
  if (ip.includes(':')) {
    const value = ipv6ToBigInt(ip);
    if (value !== null) {
      const groups = [112n, 96n, 80n, 64n].map(shift => ((value >> shift) & 0xffffn).toString(16));
      prefix = groups.join(':') + '::/64';
    }
  } else {
    const value = ipv4ToInt(ip);
    if (value !== null) prefix = [24, 16, 8].map(shift => (value >>> shift) & 255).join('.') + '.0/24';
  }
  return { ip, kind, prefix, label };
}

/** 同步本地情报：内置 + 自定义（不联网）。 */
export function localIntel(value) {
  const ip = normalizeIp(value);
  const base = classifyIp(ip);
  if (!ip) return { ...base, network: { type: 'unknown', label: '未知地址', source: 'none' }, geo: null, proxyLikely: false };

  const custom = loadCustomIntel();
  let network = null;
  if (base.kind === 'loopback') network = { type: 'loopback', label: '本机回环', source: 'builtin' };
  else if (base.kind === 'private') network = { type: 'private', label: base.label || '内网地址', source: 'builtin' };
  else {
    /* 自定义情报优先于通用保留段/内置库（显式配置的网段视为更精确） */
    let best = null;
    for (const item of custom.networks) {
      if (!cidrContains(item.parsed, ip)) continue;
      if (!best || item.parsed.prefix > best.parsed.prefix) best = item;
    }
    if (best) network = { type: best.type, label: best.label, source: 'custom' };
    else if (base.kind === 'reserved') network = { type: 'reserved', label: base.label || '保留地址', source: 'builtin' };
    else {
      let builtinBest = null;
      for (const item of compiledNetworks) {
        if (!cidrContains(item.parsed, ip)) continue;
        if (!builtinBest || item.parsed.prefix > builtinBest.parsed.prefix) builtinBest = item;
      }
      if (builtinBest) network = { type: builtinBest.type, label: builtinBest.label, source: 'builtin' };
    }
  }
  if (!network) network = { type: 'residential', label: '普通公网地址（未命中代理/数据中心库）', source: 'none' };

  let geo = null;
  const geoPools = [custom.geo, compiledGeo];
  for (const pool of geoPools) {
    let best = null;
    for (const item of pool) {
      if (!cidrContains(item.parsed, ip)) continue;
      if (!best || item.parsed.prefix > best.parsed.prefix) best = item;
    }
    if (best) {
      geo = {
        country: best.country || '',
        region: best.region || '',
        city: best.city || '',
        isp: best.isp || '',
        asn: best.asn || '',
        source: best.source || 'builtin',
      };
      break;
    }
  }

  return {
    ...base,
    network,
    geo,
    proxyLikely: ['tor', 'proxy', 'vpn'].includes(network.type),
  };
}

/* ---------------- 可选在线精确查询 ---------------- */

let geoCache = null;
let geoCacheDirty = false;
let geoCacheTimer = null;
let geoInflight = null;
const GEO_TTL_MS = IP_INTEL.geoCacheTtlMs;
const GEO_FAIL_TTL_MS = IP_INTEL.geoFailTtlMs;
const GEO_TIMEOUT_MS = IP_INTEL.geoTimeoutMs;
const IPAPI_TIMEOUT_MS = IP_INTEL.ipApiTimeoutMs;
const GEO_MAX_ENTRIES = IP_INTEL.geoMaxEntries;

function onlineEnabled() {
  const flag = String(process.env.SECURITY_GEO_LOOKUP || '');
  if (flag === '0') return false;
  if (String(process.env.PYEXAM_TEST_MODE || '') === '1') return flag === '1';
  return true;
}

function loadGeoCache() {
  if (geoCache) return geoCache;
  geoCache = {};
  try {
    if (existsSync(GEO_CACHE_FILE)) {
      const data = JSON.parse(readFileSync(GEO_CACHE_FILE, 'utf8'));
      if (data && typeof data === 'object') geoCache = data;
    }
  } catch { geoCache = {}; }
  return geoCache;
}

function scheduleGeoCacheSave() {
  geoCacheDirty = true;
  if (geoCacheTimer) return;
  geoCacheTimer = setTimeout(() => {
    geoCacheTimer = null;
    if (!geoCacheDirty) return;
    geoCacheDirty = false;
    try {
      mkdirSync(DATA_DIR, { recursive: true });
      const entries = Object.entries(geoCache || {})
        .sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0))
        .slice(0, GEO_MAX_ENTRIES);
      geoCache = Object.fromEntries(entries);
      writeFileSync(GEO_CACHE_FILE, JSON.stringify(geoCache), 'utf8');
    } catch { /* 缓存写失败不影响登录 */ }
  }, 1500);
  if (typeof geoCacheTimer.unref === 'function') geoCacheTimer.unref();
}

async function fetchIpApiGeo(ip) {
  const base = String(process.env.SECURITY_GEO_API || 'http://ip-api.com/json/').replace(/\/?$/, '/');
  const url = base + encodeURIComponent(ip)
    + '?fields=status,message,country,regionName,city,isp,org,as,asname,mobile,proxy,hosting&lang=zh-CN';
  const res = await fetch(url, {
    signal: AbortSignal.timeout(Math.min(GEO_TIMEOUT_MS, IPAPI_TIMEOUT_MS)),
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw Error('geo http ' + res.status);
  const data = await res.json();
  if (!data || data.status !== 'success') throw Error(data?.message || 'geo lookup failed');
  return {
    country: String(data.country || '').slice(0, 40),
    region: String(data.regionName || '').slice(0, 60),
    city: String(data.city || '').slice(0, 60),
    isp: String(data.isp || data.org || '').slice(0, 80),
    org: String(data.org || '').slice(0, 80),
    asn: String(data.as || data.asname || '').slice(0, 40),
    mobile: !!data.mobile,
    proxy: !!data.proxy,
    hosting: !!data.hosting,
  };
}

/**
 * 在线精确查询：腾讯位置服务 IP 定位（省市区 + 坐标）与 ip-api（ISP / 网络属性）并行，
 * 任一成功即可返回；合并结果缓存 24 小时（失败缓存 10 分钟）。
 * 在线查询仅发送 IP，不发送账号或会话信息。
 */
async function fetchOnlineGeo(ip) {
  const useTencent = tencentMapStatus().configured;
  const [tencentResult, ipapiResult] = await Promise.allSettled([
    useTencent ? tencentIpLocation(ip) : Promise.reject(Error('tencent map not configured')),
    fetchIpApiGeo(ip),
  ]);
  const tencent = tencentResult.status === 'fulfilled' ? tencentResult.value : null;
  const ipapi = ipapiResult.status === 'fulfilled' ? ipapiResult.value : null;
  if (!tencent && !ipapi) throw Error('geo lookup failed');

  return {
    country: tencent?.country || ipapi?.country || '',
    region: tencent?.province || ipapi?.region || '',
    city: tencent?.city || ipapi?.city || '',
    district: tencent?.district || '',
    adcode: tencent?.adcode || '',
    lat: tencent?.lat ?? null,
    lng: tencent?.lng ?? null,
    isp: ipapi?.isp || '',
    org: ipapi?.org || '',
    asn: ipapi?.asn || '',
    mobile: !!ipapi?.mobile,
    proxy: !!ipapi?.proxy,
    hosting: !!ipapi?.hosting,
    provider: tencent && ipapi ? 'tencent+ip-api' : tencent ? 'tencent' : 'ip-api',
  };
}

/**
 * 精确地址与网络类型：本地情报优先，缺失地理信息时尝试在线查询（带缓存）。
 * 在线查询仅发送 IP，不发送账号或会话信息；测试模式与 SECURITY_GEO_LOOKUP=0 时跳过。
 */
export async function lookupIpIntel(value) {
  const ip = normalizeIp(value);
  const local = localIntel(ip);
  if (!ip || !onlineEnabled()) return local;
  if (!['public'].includes(local.kind)) return local;

  const cache = loadGeoCache();
  const hit = cache[ip];
  const now = Date.now();
  if (hit && now - hit.at < (hit.fail ? GEO_FAIL_TTL_MS : GEO_TTL_MS)) {
    if (hit.fail) return local;
    return mergeOnline(local, hit.data);
  }

  /* 合并并发查询：同一时刻只允许一个在线请求，避免拖慢登录 */
  if (!geoInflight) {
    geoInflight = (async () => {
      try {
        const data = await fetchOnlineGeo(ip);
        cache[ip] = { at: Date.now(), data };
        scheduleGeoCacheSave();
        return data;
      } catch {
        cache[ip] = { at: Date.now(), fail: true };
        scheduleGeoCacheSave();
        return null;
      } finally {
        geoInflight = null;
      }
    })();
  }
  let result = null;
  try { result = await Promise.race([geoInflight, new Promise(resolve => setTimeout(() => resolve(null), GEO_TIMEOUT_MS + 200))]); } catch { result = null; }
  return result ? mergeOnline(local, result) : local;
}

function mergeOnline(local, online) {
  const geo = {
    country: online.country || local.geo?.country || '',
    region: online.region || local.geo?.region || '',
    city: online.city || local.geo?.city || '',
    district: online.district || '',
    adcode: online.adcode || '',
    lat: online.lat ?? null,
    lng: online.lng ?? null,
    isp: online.isp || local.geo?.isp || '',
    asn: online.asn || local.geo?.asn || '',
    source: 'online',
    provider: online.provider || 'ip-api',
  };
  let network = local.network;
  if (network.type === 'residential' || network.type === 'unknown') {
    if (online.proxy) network = { type: 'proxy', label: '在线情报：代理/VPN', source: 'online' };
    else if (online.hosting) network = { type: 'datacenter', label: '在线情报：数据中心/托管', source: 'online' };
    else if (online.mobile) network = { type: 'mobile', label: '移动网络', source: 'online' };
  }
  return {
    ...local,
    geo,
    network,
    online: {
      proxy: !!online.proxy,
      hosting: !!online.hosting,
      mobile: !!online.mobile,
      org: online.org || '',
      provider: online.provider || 'ip-api',
    },
    proxyLikely: ['tor', 'proxy', 'vpn'].includes(network.type) || !!online.proxy,
  };
}

/* ---------------- 代理头检测 ---------------- */

const PROXY_HEADERS = [
  'via', 'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip',
  'x-proxyuser-ip', 'proxy-connection', 'x-originating-ip', 'true-client-ip', 'cf-connecting-ip',
  'x-client-ip', 'x-remote-ip', 'x-cluster-client-ip', 'fastly-client-ip', 'x-azure-clientip',
  'x-proxy-id', 'client-ip', 'x-true-ip',
];

/**
 * 解析请求里的代理/转发头。
 * 直连部署下公网来源携带这些头 → 代理或伪造迹象；
 * 对端是本机/内网且携带转发头 → 可能是反向代理部署（未设 TRUST_PROXY 时仅提示，不重罚）。
 */
export function analyzeProxyHeaders(headers = {}, directIp = '', { trustProxy = false } = {}) {
  const map = {};
  for (const [key, value] of Object.entries(headers || {})) {
    if (value === undefined || value === null) continue;
    map[String(key).toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  const present = PROXY_HEADERS.filter(name => map[name] && map[name].trim());
  const chain = [];
  const xff = map['x-forwarded-for'] || '';
  for (const part of xff.split(',')) {
    const candidate = normalizeIp(part);
    if (candidate && !chain.includes(candidate)) chain.push(candidate);
  }
  for (const name of ['forwarded']) {
    const raw = map[name] || '';
    for (const part of raw.split(/[,;]/)) {
      const match = /for="?\[?([^\]";,]+)/i.exec(part);
      if (match) {
        const candidate = normalizeIp(match[1]);
        if (candidate && !chain.includes(candidate)) chain.push(candidate);
      }
    }
  }
  for (const name of ['x-real-ip', 'true-client-ip', 'cf-connecting-ip', 'x-originating-ip', 'x-client-ip', 'x-remote-ip', 'x-cluster-client-ip', 'fastly-client-ip', 'x-azure-clientip', 'x-true-ip', 'client-ip']) {
    const candidate = normalizeIp(map[name]);
    if (candidate && !chain.includes(candidate)) chain.push(candidate);
  }

  const ip = normalizeIp(directIp);
  const directPrivate = !ip || ip === '::1' || /^127\./.test(ip) || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|169\.254\.)/.test(ip) || ip.includes(':') && /^(fc|fd|fe8|fe9|fea|feb)/i.test(ip);
  const hasForward = present.length > 0;
  const hops = chain.length;
  const reasons = [];
  let proxyHint = false;
  let reverseProxy = false;

  if (hasForward) {
    if (directPrivate) {
      reverseProxy = true;
      reasons.push('对端为内网/本机并携带转发头，疑似反向代理部署（未启用 TRUST_PROXY 时不会采信客户端地址）');
    } else {
      proxyHint = true;
      reasons.push('公网来源携带代理/转发请求头（' + present.slice(0, 4).join('、') + '）');
    }
    if (hops > 1) {
      reasons.push('转发链包含 ' + hops + ' 个地址，疑似多级代理');
      if (!directPrivate) proxyHint = true;
    }
    if (map['via'] || map['proxy-connection']) {
      reasons.push('存在 Via / Proxy-Connection 头');
      if (!directPrivate) proxyHint = true;
    }
    if (map['forwarded'] && !map['x-forwarded-for']) {
      reasons.push('使用标准 Forwarded 头');
      if (!directPrivate) proxyHint = true;
    }
    if (trustProxy && chain.length && ip && chain[0] !== ip && !directPrivate) {
      /* 启用 TRUST_PROXY 时入口已按首跳取地址；若头里的首跳与解析结果不一致，说明链被篡改或经过多层代理 */
      reasons.push('转发链首跳与解析地址不一致，疑似代理链或头伪造');
      proxyHint = true;
    }
  }
  return { present, chain, hops, proxyHint, reverseProxy, reasons, trustProxy: !!trustProxy };
}

/* ---------------- 客户端信号解析与评估 ---------------- */

function sanitizeString(value, max = 120) {
  return String(value == null ? '' : value).slice(0, max);
}

function sanitizeNumber(value, fallback = 0, min = -100000, max = 100000) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/** 清洗前端上报的环境与行为信号，拒绝异常结构与超大字段。 */
export function parseClientSignals(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const signals = {};
  if (raw.webdriver === true) signals.webdriver = true;
  if (Array.isArray(raw.automationGlobals)) {
    signals.automationGlobals = raw.automationGlobals
      .filter(item => typeof item === 'string')
      .slice(0, 8)
      .map(item => item.slice(0, 40));
  }
  if (raw.plugins != null) signals.plugins = Math.round(sanitizeNumber(raw.plugins, 0, 0, 999));
  if (Array.isArray(raw.languages)) signals.languages = raw.languages.filter(item => typeof item === 'string').slice(0, 6).map(item => item.slice(0, 20));
  if (raw.timezone != null) signals.timezone = sanitizeString(raw.timezone, 60);
  if (raw.timezoneOffset != null) signals.timezoneOffset = Math.round(sanitizeNumber(raw.timezoneOffset, 0, -900, 900));
  if (raw.screen && typeof raw.screen === 'object') {
    signals.screen = {
      w: Math.round(sanitizeNumber(raw.screen.w, 0, 0, 20000)),
      h: Math.round(sanitizeNumber(raw.screen.h, 0, 0, 20000)),
      availW: Math.round(sanitizeNumber(raw.screen.availW, 0, 0, 20000)),
      availH: Math.round(sanitizeNumber(raw.screen.availH, 0, 0, 20000)),
      colorDepth: Math.round(sanitizeNumber(raw.screen.colorDepth, 0, 0, 64)),
      pixelRatio: sanitizeNumber(raw.screen.pixelRatio, 0, 0, 20),
      extended: raw.screen.extended === true,
    };
  }
  if (raw.hardwareConcurrency != null) signals.hardwareConcurrency = Math.round(sanitizeNumber(raw.hardwareConcurrency, 0, 0, 1024));
  if (raw.deviceMemory != null) signals.deviceMemory = sanitizeNumber(raw.deviceMemory, 0, 0, 1024);
  if (raw.webglRenderer != null) signals.webglRenderer = sanitizeString(raw.webglRenderer, 160);
  if (raw.webglVendor != null) signals.webglVendor = sanitizeString(raw.webglVendor, 120);
  if (raw.touch === true) signals.touch = true;
  if (raw.media && typeof raw.media === 'object') {
    signals.media = {
      audio: Math.round(sanitizeNumber(raw.media.audio, 0, 0, 100)),
      video: Math.round(sanitizeNumber(raw.media.video, 0, 0, 100)),
    };
  }
  if (raw.interaction && typeof raw.interaction === 'object') {
    const it = raw.interaction;
    signals.interaction = {
      trustedClicks: Math.round(sanitizeNumber(it.trustedClicks, 0, 0, 100000)),
      trustedKeys: Math.round(sanitizeNumber(it.trustedKeys, 0, 0, 100000)),
      trustedInputs: Math.round(sanitizeNumber(it.trustedInputs, 0, 0, 100000)),
      synthetic: Math.round(sanitizeNumber(it.synthetic, 0, 0, 100000)),
      samples: Math.round(sanitizeNumber(it.samples, 0, 0, 200)),
      cv: sanitizeNumber(it.cv, -1, -1, 100),
      elapsedMs: Math.round(sanitizeNumber(it.elapsedMs, 0, 0, 86400000)),
    };
  }
  if (raw.visibilityChanges != null) signals.visibilityChanges = Math.round(sanitizeNumber(raw.visibilityChanges, 0, 0, 10000));
  if (raw.connection && typeof raw.connection === 'object') {
    signals.connection = {
      effectiveType: sanitizeString(raw.connection.effectiveType, 20),
      rtt: Math.round(sanitizeNumber(raw.connection.rtt, 0, 0, 100000)),
    };
  }
  return signals;
}

const VIRTUAL_RENDERER_RE = /(swiftshader|llvmpipe|softpipe|virtualbox|vmware|qemu|parallels|microsoft basic render|basic render driver|hyper-v|citrix|rdp|virtual|bochs|mali-4|apple software)/i;
const REMOTE_UA_RE = /(remote desktop|rdp|citrix|vmware horizon|anydesk|teamviewer|splashtop|parsec|vnc|xrdp)/i;

/**
 * 评估客户端环境信号：
 *   · 操控检测：webdriver / 自动化框架全局变量（硬规则，直接判高风险）、合成事件、机械节奏、无真实交互、无头 UA、插件/语言异常；
 *   · 远程检测：虚拟/远程图形渲染器、远程桌面 UA、扩展屏/投屏、异常屏幕规格、低硬件规格、无媒体设备。
 */
export function evaluateClientSignals(raw, { ua = '' } = {}) {
  const signals = parseClientSignals(raw);
  const result = {
    score: 0, reasons: [], hard: null,
    flags: { automation: false, manipulation: false, remote: false, webdriver: false, headless: false, synthetic: 0, trusted: 0 },
    details: {},
  };
  if (!signals) return result;

  const uaText = String(ua || '');
  const interaction = signals.interaction || null;
  const trusted = interaction ? interaction.trustedClicks + interaction.trustedKeys + interaction.trustedInputs : 0;
  const synthetic = interaction ? interaction.synthetic : 0;
  result.flags.trusted = trusted;
  result.flags.synthetic = synthetic;

  const add = (points, reason) => {
    result.score += points;
    if (reason) result.reasons.push(reason);
  };

  /* ---- 操控检测 ---- */
  const globals = Array.isArray(signals.automationGlobals) ? signals.automationGlobals.filter(Boolean) : [];
  if (signals.webdriver === true) {
    result.hard = 'automation';
    result.flags.webdriver = true;
    result.flags.automation = true;
    add(40, '操控检测：navigator.webdriver 为真（自动化框架）');
  }
  if (globals.length) {
    result.hard = 'automation';
    result.flags.automation = true;
    add(40, '操控检测：检测到自动化框架特征（' + globals.slice(0, 3).join('、') + '）');
  }
  if (/headlesschrome|phantomjs|selenium|webdriver|puppeteer|playwright/i.test(uaText)) {
    result.flags.headless = true;
    result.flags.automation = true;
    add(20, '操控检测：无头/自动化浏览器 UA');
  }
  if (synthetic > 0) {
    result.flags.manipulation = true;
    if (synthetic >= Math.max(1, trusted)) add(25, '操控检测：交互事件以脚本合成事件为主（' + synthetic + ' 次）');
    else add(8, '操控检测：存在少量脚本合成事件（' + synthetic + ' 次）');
  }
  if (interaction && trusted === 0 && synthetic === 0 && signals.webdriver !== true && !globals.length) {
    /* 正常用户提交登录至少会有点击或键盘事件；密码管理器自动提交可能没有，给低权重 */
    add(12, '操控检测：未检测到真实人工交互事件');
    result.flags.manipulation = true;
  }
  if (interaction && interaction.samples >= 8 && interaction.cv >= 0 && interaction.cv < 0.12) {
    add(15, '操控检测：操作节奏高度机械（间隔波动 ' + interaction.cv.toFixed(2) + '）');
    result.flags.manipulation = true;
  }
  if (signals.plugins === 0 && Array.isArray(signals.languages) && signals.languages.length === 0 && signals.webdriver !== true) {
    add(8, '操控检测：浏览器插件与语言信息均为空（疑似无头环境）');
    result.flags.headless = true;
  }

  /* ---- 远程检测 ---- */
  const renderer = String(signals.webglRenderer || '');
  if (renderer && VIRTUAL_RENDERER_RE.test(renderer)) {
    result.flags.remote = true;
    add(30, '远程检测：虚拟/远程图形渲染器（' + renderer.slice(0, 48) + '）');
  }
  if (REMOTE_UA_RE.test(uaText)) {
    result.flags.remote = true;
    add(25, '远程检测：UA 含远程桌面/远程控制特征');
  }
  if (signals.screen?.extended === true) {
    result.flags.remote = true;
    add(12, '远程检测：检测到扩展屏幕/多屏投屏');
  }
  if (signals.screen && (signals.screen.w > 0 && signals.screen.h > 0) && (signals.screen.w < 800 || signals.screen.h < 500 || (signals.screen.colorDepth > 0 && signals.screen.colorDepth <= 16))) {
    result.flags.remote = true;
    add(15, '远程检测：屏幕规格异常（' + signals.screen.w + '×' + signals.screen.h + '，' + signals.screen.colorDepth + ' 位色）');
  }
  const cores = signals.hardwareConcurrency || 0;
  const memory = signals.deviceMemory || 0;
  if (cores > 0 && cores <= 2 && memory > 0 && memory <= 2) {
    result.flags.remote = true;
    add(15, '远程检测：硬件规格异常偏低（' + cores + ' 核 / ' + memory + ' GB，疑似虚拟机或远程环境）');
  }
  if (signals.media && signals.media.video === 0 && signals.media.audio === 0 && cores > 0 && cores <= 4) {
    result.flags.remote = true;
    add(10, '远程检测：未检测到摄像头与音频设备（远程桌面/虚拟机常见）');
  }

  result.score = Math.min(100, result.score);
  result.details = {
    webdriver: signals.webdriver === true,
    automationGlobals: globals,
    headlessUa: result.flags.headless,
    synthetic,
    trusted,
    renderer: renderer.slice(0, 80),
    screen: signals.screen || null,
    cores,
    memory,
    timezoneOffset: Number.isFinite(signals.timezoneOffset) ? signals.timezoneOffset : null,
  };
  return result;
}

/* ---------------- 本机远程控制环境检测（管理员可见） ---------------- */

const REMOTE_TOOL_RE = /(anydesk|teamviewer|todesk|sunlogin|oray|rustdesk|vnc|mstsc|rdpclip|parsec|splashtop|ammyy|screenconnect|logmein|nomachine|xrdp)/i;
const REMOTE_PORTS = new Set([3389, 5900, 5901, 5938, 5985, 5986, 21115, 21116, 21117, 21118, 40080]);
let hostScanCache = { at: 0, data: null };
const HOST_SCAN_TTL_MS = IP_INTEL.hostScanTtlMs;

function execFileText(cmd, args, timeout = 2200) {
  return new Promise(resolve => {
    try {
      execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout) => resolve(error ? '' : String(stdout || '')));
    } catch { resolve(''); }
  });
}

/**
 * 扫描运行本服务的机器上是否存在远程控制软件或常见远程端口（RDP/VNC/TeamViewer 等）。
 * 仅用于后台安全中心提示与考试机环境巡检；测试模式跳过。
 */
export async function remoteHostScan() {
  const now = Date.now();
  if (hostScanCache.data && now - hostScanCache.at < HOST_SCAN_TTL_MS) return hostScanCache.data;
  const base = { available: true, skipped: false, tools: [], ports: [], at: now };
  if (String(process.env.PYEXAM_TEST_MODE || '') === '1') {
    hostScanCache = { at: now, data: { ...base, available: false, skipped: true } };
    return hostScanCache.data;
  }
  try {
    if (process.platform === 'win32') {
      const tasks = await execFileText('tasklist', ['/FO', 'CSV', '/NH']);
      const tools = new Set();
      for (const line of tasks.split(/\r?\n/)) {
        const match = /^"([^"]+)"/.exec(line);
        if (match && REMOTE_TOOL_RE.test(match[1])) tools.add(match[1]);
      }
      const netstat = await execFileText('netstat', ['-ano', '-p', 'tcp']);
      const ports = new Set();
      for (const line of netstat.split(/\r?\n/)) {
        const m = /\bTCP\s+\S+:(\d+)\s+\S+\s+LISTENING\b/i.exec(line);
        if (m) {
          const port = Number(m[1]);
          if (REMOTE_PORTS.has(port)) ports.add(port);
        }
      }
      base.tools = [...tools].slice(0, 12);
      base.ports = [...ports].sort((a, b) => a - b);
    } else if (process.platform === 'linux') {
      const ps = await execFileText('ps', ['-eo', 'comm=']);
      const tools = new Set();
      for (const line of ps.split(/\r?\n/)) {
        const name = line.trim();
        if (name && REMOTE_TOOL_RE.test(name)) tools.add(name);
      }
      const ports = new Set();
      try {
        const proc = readFileSync('/proc/net/tcp', 'utf8');
        for (const line of proc.split(/\r?\n/).slice(1)) {
          const cols = line.trim().split(/\s+/);
          if (cols.length < 4 || cols[3] !== '0A') continue;
          const port = parseInt(cols[1].split(':').pop(), 16);
          if (REMOTE_PORTS.has(port)) ports.add(port);
        }
      } catch { /* 忽略 */ }
      base.tools = [...tools].slice(0, 12);
      base.ports = [...ports].sort((a, b) => a - b);
    } else {
      base.available = false;
    }
  } catch (err) {
    base.error = err.message;
  }
  hostScanCache = { at: now, data: base };
  return base;
}

/** 情报库统计，供后台展示。 */
export function intelStats() {
  const custom = loadCustomIntel();
  return {
    builtinNetworks: compiledNetworks.length + compiledReserved.length,
    builtinGeo: compiledGeo.length,
    customGeo: custom.geo.length,
    customNetworks: custom.networks.length,
    customError: custom.error || '',
    online: onlineEnabled(),
    tencentMap: tencentMapStatus().configured,
    cacheSize: geoCache ? Object.keys(geoCache).length : 0,
  };
}

/** 生成用于事件/账号画像的简短标签。 */
export function intelTags(intel) {
  const tags = [];
  if (!intel) return tags;
  if (intel.network && intel.network.type && !['residential', 'unknown'].includes(intel.network.type)) {
    const map = { tor: 'Tor 出口', proxy: '代理/VPN', vpn: 'VPN', datacenter: '数据中心', private: '内网', reserved: '保留网段', loopback: '本机', mobile: '移动网络' };
    tags.push(map[intel.network.type] || intel.network.type);
  }
  if (intel.proxyLikely) tags.push('代理风险');
  if (intel.geo && (intel.geo.country || intel.geo.city)) {
    const parts = [intel.geo.country, intel.geo.region, intel.geo.city, intel.geo.district].filter(Boolean);
    tags.push(parts.join(' '));
  }
  return tags;
}
