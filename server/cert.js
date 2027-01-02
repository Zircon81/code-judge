/**
 * 本地 HTTPS 证书：一次性解决的方案。
 *
 * 之前用「自签证书」——自己既是证书又是 CA。代价是每次 IP 变化重签，
 * 就产生一张全新的证书，用户装进信任存储的那张立刻作废，浏览器又报不安全。
 *
 * 现在改成两层：
 *   ① 本地 CA（10 年，只在缺失时生成，永不重签）
 *   ② 服务器证书（2 年，由 CA 签发，IP 变了就重签）
 *
 * 用户只需要装一次 ca.cer。之后无论服务器证书重签多少次，信任关系都不变。
 * 这正是 mkcert 一类工具的做法。
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile, stat, rm } from 'node:fs/promises';
import path from 'node:path';
import { CERT } from './config.js';
import { restrictKeyFile } from './vault.js';

const exec = promisify(execFile);

/** PFX 口令：默认兼容既有证书；新部署可用 PYEXAM_CERT_PASSPHRASE 指定更强口令。 */
const PFX_PASSPHRASE = CERT.pfxPassphrase;
const CA_YEARS = CERT.caYears;
const SERVER_DAYS = CERT.serverDays;

/** SAN 里最多保留多少个地址（见 config.js CERT）。 */
const MAX_SAN_HOSTS = CERT.maxSanHosts;

const IS_WINDOWS = process.platform === 'win32';

const isIp = host => /^\d{1,3}(\.\d{1,3}){3}$/.test(host);

/**
 * 确保证书就绪。
 * @param {string} dir
 * @param {string[]} hosts 需要写进服务器证书 SAN 的主机名与 IP
 * @returns {Promise<null|{pfx:Buffer, caCerPath:string, hosts:string[],
 *   caCreated:boolean, serverCreated:boolean}>}
 */
export async function ensureCertificate(dir, hosts) {
  await mkdir(dir, { recursive: true });

  const caPfxPath = path.join(dir, 'ca.pfx');
  const caCerPath = path.join(dir, 'ca.cer');
  const serverPfxPath = path.join(dir, 'server.pfx');
  const metaPath = path.join(dir, 'meta.json');

  const wanted = [...new Set(hosts.filter(Boolean))].sort();
  const caExists = await exists(caPfxPath) && await exists(caCerPath);

  const meta = await readJson(metaPath);
  const prevHosts = (meta && Array.isArray(meta.hosts)) ? meta.hosts : [];

  let serverFresh = false;
  if (prevHosts.length && await exists(serverPfxPath)) {
    // 判断依据是「当前这些地址是否都已在证书里」，不是「两次列表是否相同」。
    // 少一个网卡不该触发重签。
    const covers = wanted.every(h => prevHosts.includes(h));
    const age = Date.now() - (meta.serverCreatedAt || 0);
    serverFresh = covers && age < (SERVER_DAYS - CERT.renewBeforeDays) * 24 * 3600 * 1000;
  }

  /* PFX 含 CA / 服务器私钥，权限收紧到仅当前用户 */
  const restrictPfx = async () => {
    await restrictKeyFile(caPfxPath);
    await restrictKeyFile(serverPfxPath);
  };

  if (caExists && serverFresh) {
    await restrictPfx();
    return {
      pfx: await readFile(serverPfxPath),
      caCerPath,
      hosts: prevHosts,
      caCreated: false,
      serverCreated: false,
    };
  }

  /* 重签时把历史地址一起写进去 —— 地址列表只增不减。
   *
   * 这是「换网就要重装证书」的关键：以前每次重签只写当前地址，
   * 于是换到新网签一次、切回旧网又签一次，来回折腾。
   * 现在旧地址一直留在证书里，切回去直接命中，不再重签。
   *
   * 上限 40 条：SAN 太长会让证书体积膨胀，个别客户端还有硬上限。
   * localhost / 127.0.0.1 永远保留，其余按时间从旧到新淘汰。
   */
  const ESSENTIAL = ['localhost', '127.0.0.1'];
  const extras = [...new Set([...prevHosts.filter(h=>!wanted.includes(h)), ...wanted])].filter(h => !ESSENTIAL.includes(h));
  const hostsToSign = [
    ...ESSENTIAL,
    ...extras.slice(-(MAX_SAN_HOSTS - ESSENTIAL.length)),
  ];

  if (!caExists) {
    console.log('[cert] 生成本地 CA（10 年有效，只需装一次）');
  }
  if (caExists && !serverFresh) {
    console.log('[cert] 服务器证书需要更新（当前地址不在证书里，或已临近过期）');
  }

  const ok = IS_WINDOWS
    ? await makeWithPowerShell(dir, { wanted: hostsToSign, caExists })
    : await makeWithOpenSSL(dir, { wanted: hostsToSign, caExists });

  if (!ok) return null;

  await writeFile(metaPath, JSON.stringify({
    hosts: hostsToSign,
    serverCreatedAt: Date.now(),
    caCreatedAt: meta?.caCreatedAt || Date.now(),
    platform: process.platform,
  }, null, 2), 'utf8');
  await restrictPfx();

  return {
    pfx: await readFile(serverPfxPath),
    caCerPath,
    hosts: hostsToSign,
    caCreated: !caExists,
    serverCreated: true,
  };
}

/* ---------------- Windows：.NET CertificateRequest ---------------- */

async function makeWithPowerShell(dir, { wanted, caExists }) {
  const q = p => p.split("'").join("''");

  const sanLines = wanted.map(h => (isIp(h)
    ? `$san.AddIpAddress([System.Net.IPAddress]::Parse('${h}'))`
    : `$san.AddDnsName('${h}')`));

  const lines = [
    "$ErrorActionPreference = 'Stop'",
    `$caPfx = '${q(path.resolve(dir, 'ca.pfx'))}'`,
    `$caCer = '${q(path.resolve(dir, 'ca.cer'))}'`,
    `$srvPfx = '${q(path.resolve(dir, 'server.pfx'))}'`,
    `$pass = '${PFX_PASSPHRASE}'`,
    '',
    '$EKU_SERVER = "1.3.6.1.5.5.7.3.1"',
    '',
    `if (-not ${caExists ? '$true' : '$false'}) {`,
    '  # 生成 CA',
    '  $caKey = [System.Security.Cryptography.RSA]::Create(4096)',
    "  $caReq = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(",
    "    'CN=Python Exam IDE Local CA, O=Python Exam IDE, C=CN', $caKey,",
    '    [System.Security.Cryptography.HashAlgorithmName]::SHA256,',
    '    [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)',
    '  $caReq.CertificateExtensions.Add(',
    '    [System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true, $false, 0, $true))',
    '  $caReq.CertificateExtensions.Add(',
    '    [System.Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new(',
    '      [System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyCertSign -bor ',
    '      [System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::CrlSign, $true))',
    "  $caReq.CertificateExtensions.Add(",
    "    [System.Security.Cryptography.X509Certificates.X509SubjectKeyIdentifierExtension]::new($caReq.PublicKey, $false))",
    '  $caCert = $caReq.CreateSelfSigned(',
    '    [DateTimeOffset]::Now.AddDays(-1), [DateTimeOffset]::Now.AddYears(' + CA_YEARS + '))',
    '  # 导出再导入，确保私钥可导出（直接导出临时密钥常失败）',
    '  $caBytes = $caCert.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx, $pass)',
    '  [System.IO.File]::WriteAllBytes($caPfx, $caBytes)',
    '  [System.IO.File]::WriteAllBytes($caCer,',
    '    $caCert.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Cert))',
    '  Write-Output "CA_CREATED"',
    '}',
    '',
    '# 用 CA 签服务器证书',
    '$ca = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new(',
    '  $caPfx, $pass,',
    '  [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::Exportable)',
    '$srvKey = [System.Security.Cryptography.RSA]::Create(2048)',
    "$srvReq = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(",
    "  'CN=Python Exam IDE (local)', $srvKey,",
    '  [System.Security.Cryptography.HashAlgorithmName]::SHA256,',
    '  [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)',
    '$san = [System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()',
    ...sanLines,
    '$srvReq.CertificateExtensions.Add($san.Build())',
    '$srvReq.CertificateExtensions.Add(',
    '  [System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false, $false, 0, $true))',
    '$eku = [System.Security.Cryptography.OidCollection]::new()',
    '$eku.Add([System.Security.Cryptography.Oid]::new($EKU_SERVER)) | Out-Null',
    '$srvReq.CertificateExtensions.Add(',
    '  [System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($eku, $false))',
    '',
    // 所有参数都用强类型变量。内联表达式会让 PowerShell 选错 Create 重载，
    // 表现是 notAfter 被忽略、证书有效期只剩 1 天，浏览器报 SEC_E_CERT_EXPIRED。
    '[DateTimeOffset]$notBefore = [DateTimeOffset]::Now.AddDays(-1)',
    `[DateTimeOffset]$notAfter = [DateTimeOffset]::Now.AddDays(${SERVER_DAYS})`,
    '[byte[]]$serial = New-Object byte[] 16',
    '[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($serial)',
    '$signed = $srvReq.Create($ca, $notBefore, $notAfter, $serial)',
    // CopyWithPrivateKey 是扩展方法，PowerShell 里只能通过静态类调用；
    // 写成 $signed.CopyWithPrivateKey(...) 会报"找不到该方法"
    '$full = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::CopyWithPrivateKey($signed, $srvKey)',
    '$srvBytes = $full.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx, $pass)',
    '[System.IO.File]::WriteAllBytes($srvPfx, $srvBytes)',
    'Write-Output "SERVER_CREATED"',
    '$full.Dispose(); $ca.Dispose(); $srvKey.Dispose()',
  ];

  const scriptPath = path.join(dir, 'gen-cert.ps1');
  try {
    await writeFile(scriptPath, lines.join('\r\n') + '\r\n', 'utf8');
    const { stdout } = await exec('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
    ], { timeout: 60000, windowsHide: true });

    const out = String(stdout || '');
    if (out.includes('CA_CREATED')) console.log('[cert] CA 已生成：' + path.basename(dir) + '/ca.cer');
    if (out.includes('SERVER_CREATED')) console.log('[cert] 服务器证书已签发（SAN: ' + wanted.join(', ') + '）');
    return await exists(path.join(dir, 'server.pfx'));
  } catch (err) {
    const detail = (err.stderr || err.message || String(err)).toString().split(/\r?\n/).filter(Boolean)[0];
    console.error('[cert] 生成失败：' + detail);
    return false;
  } finally {
    try { await rm(scriptPath, { force: true }); } catch { /* 临时文件清理失败不影响证书结果 */ }
  }
}

/* ---------------- 其它平台：openssl ---------------- */

async function makeWithOpenSSL(dir, { wanted, caExists }) {
  const caKey = path.join(dir, 'ca.key');
  const caCrt = path.join(dir, 'ca.crt');
  const caCer = path.join(dir, 'ca.cer');
  const srvKey = path.join(dir, 'server.key');
  const srvCrt = path.join(dir, 'server.crt');
  const caPfx = path.join(dir, 'ca.pfx');
  const srvPfx = path.join(dir, 'server.pfx');
  const san = wanted.map(h => (isIp(h) ? 'IP:' + h : 'DNS:' + h)).join(',');

  try {
    if (!caExists) {
      await exec('openssl', [
        'req', '-x509', '-newkey', 'rsa:4096', '-nodes',
        '-keyout', caKey, '-out', caCrt,
        '-days', String(CA_YEARS * 365),
        '-subj', '/CN=Python Exam IDE Local CA/O=Python Exam IDE/C=CN',
        '-addext', 'basicConstraints=critical,CA:TRUE',
        '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
      ], { timeout: 40000 });
      await exec('openssl', ['x509', '-in', caCrt, '-outform', 'der', '-out', caCer], { timeout: CERT.commandTimeoutMs });
      await exec('openssl', [
        'pkcs12', '-export', '-out', caPfx, '-inkey', caKey, '-in', caCrt,
        '-passout', 'pass:' + PFX_PASSPHRASE,
      ], { timeout: 20000 });
    }

    await exec('openssl', [
      'req', '-newkey', 'rsa:2048', '-nodes', '-keyout', srvKey, '-out', path.join(dir, 'server.csr'),
      '-subj', '/CN=Python Exam IDE (local)',
    ], { timeout: CERT.commandTimeoutMs });

    const extFile = path.join(dir, 'server.ext');
    await writeFile(extFile, [
      'basicConstraints=CA:FALSE',
      'keyUsage=digitalSignature,keyEncipherment',
      'extendedKeyUsage=serverAuth',
      'subjectAltName=' + san,
    ].join('\n'), 'utf8');

    await exec('openssl', [
      'x509', '-req', '-in', path.join(dir, 'server.csr'),
      '-CA', caCrt, '-CAkey', caKey, '-CAcreateserial',
      '-out', srvCrt, '-days', String(SERVER_DAYS), '-extfile', extFile,
    ], { timeout: 20000 });

    await exec('openssl', [
      'pkcs12', '-export', '-out', srvPfx, '-inkey', srvKey, '-in', srvCrt,
      '-passout', 'pass:' + PFX_PASSPHRASE,
    ], { timeout: 20000 });

    console.log('[cert] 已用 openssl 签发证书（SAN: ' + wanted.join(', ') + '）');
    return await exists(srvPfx);
  } catch (err) {
    console.error('[cert] openssl 生成失败：' + (err.message || err).toString().split('\n')[0]);
    return false;
  }
}

/* ---------------- 工具 ---------------- */

async function exists(p) {
  try { await stat(p); return true; } catch { return false; }
}

async function readJson(p) {
  try { return JSON.parse(await readFile(p, 'utf8')); } catch { return null; }
}

export { PFX_PASSPHRASE };
