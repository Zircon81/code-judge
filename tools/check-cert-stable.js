/**
 * 服务器证书不该因为地址来回变而反复重签。
 *   ① 首次签发
 *   ② 新增地址 → 重签一次，且旧地址被保留
 *   ③ 去掉地址（换走）→ 不重签
 *   ④ 切回旧地址 → **不重签**（这是「换局域网就更新」的关键）
 *   ⑤ 同样的地址再跑一次 → 不重签
 * 用法：node tools/check-cert-stable.js
 */
import path from 'node:path';
import { rm, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data-test-certs');

const { ensureCertificate } = await import(
  'file://' + path.join(ROOT, 'server', 'cert.js').replace(/\\/g, '/')
);

await rm(DIR, { recursive: true, force: true });

const A = ['localhost', '127.0.0.1', '192.168.1.10'];
const B = ['localhost', '127.0.0.1', '192.168.1.10', '192.168.1.20'];
const C = ['localhost', '127.0.0.1', '192.168.1.20'];

const out = {};

try {
  const r1 = await ensureCertificate(DIR, A);
  out.first = { created: r1.serverCreated, hosts: r1.hosts };

  const r2 = await ensureCertificate(DIR, B);
  out.addAddress = {
    created: r2.serverCreated,
    hosts: r2.hosts,
    // 新地址进来了，旧地址也还在
    keptOld: r2.hosts.includes('192.168.1.10'),
    hasNew: r2.hosts.includes('192.168.1.20'),
  };

  const r3 = await ensureCertificate(DIR, C);
  out.removedAddress = { created: r3.serverCreated };

  // 关键：切回只有 .10 的网络（.20 还在累积列表里，但不缺 .10）
  const r4 = await ensureCertificate(DIR, A);
  out.switchBack = { created: r4.serverCreated, mustBeFalse: r4.serverCreated === false };

  const r5 = await ensureCertificate(DIR, A);
  out.repeat = { created: r5.serverCreated };

  // 累积是否持久化到 meta.json
  const meta = JSON.parse(await readFile(path.join(DIR, 'meta.json'), 'utf8'));
  out.meta = { hosts: meta.hosts, hasBoth: meta.hosts.includes('192.168.1.10') && meta.hosts.includes('192.168.1.20') };

  // SAN 上限
  const many = ['localhost', '127.0.0.1', ...Array.from({ length: 60 }, (_, i) => `10.0.${Math.floor(i / 255)}.${i % 255}`)];
  const r6 = await ensureCertificate(DIR, many);
  out.cap = { total: r6.hosts.length, withinLimit: r6.hosts.length <= 40, keptEssential: r6.hosts.includes('localhost') && r6.hosts.includes('127.0.0.1') };
} finally {
  await rm(DIR, { recursive: true, force: true });
}

console.log(JSON.stringify(out, null, 1));
