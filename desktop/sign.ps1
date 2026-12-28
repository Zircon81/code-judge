<#
  Code Judge 代码签名脚本（自签名发布者证书 + signtool Authenticode 签名）

  用法：
    powershell -NoProfile -ExecutionPolicy Bypass -File sign.ps1 -Init
        创建（或复用）当前用户证书存储中的代码签名证书，并导出公钥证书 certs/CodeJudge-Publisher.cer
    powershell -NoProfile -ExecutionPolicy Bypass -File sign.ps1 -Init -Trust
        同上，并把发布者证书导入当前用户的「受信任的根证书颁发机构」与「受信任的发布者」
    powershell -NoProfile -ExecutionPolicy Bypass -File sign.ps1 -File <路径>
        用发布者证书对指定文件做 Authenticode 签名（Tauri signCommand 构建时自动调用）
    powershell -NoProfile -ExecutionPolicy Bypass -File sign.ps1 -Status [文件]
        查看桌面可执行文件与安装包的签名状态

  说明：
    - 私钥只保存在当前用户的证书存储（不可导出），不会写入仓库或安装包。
    - 公钥证书导出到 desktop/certs/CodeJudge-Publisher.cer，随安装包附带并内嵌到客户端。
    - 自签名证书只能在已信任该证书的电脑上显示为「有效签名 / Zircon81 发布者」；
      其他电脑首次运行时可从客户端「发布者签名与信任中心」导出并信任，或手动导入到
      「受信任的根证书颁发机构」+「受信任的发布者」。
#>
param(
  [string]$File,
  [switch]$Init,
  [switch]$Trust,
  [switch]$Status,
  [switch]$Finalize
)
$ErrorActionPreference = 'Stop'
$subject = 'CN=Zircon81 Code Judge, O=Zircon81'
$certsDir = Join-Path $PSScriptRoot 'certs'
$cerPath = Join-Path $certsDir 'CodeJudge-Publisher.cer'

function Get-SigningCertificate {
  $existing = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert -ErrorAction SilentlyContinue |
    Where-Object { $_.Subject -eq $subject -and $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date).AddDays(30) } |
    Sort-Object NotAfter -Descending | Select-Object -First 1
  if ($existing) { return $existing }
  New-Item -ItemType Directory -Force -Path $certsDir | Out-Null
  return New-SelfSignedCertificate -Type CodeSigningCert -Subject $subject -FriendlyName 'Code Judge Publisher (self-signed)' -CertStoreLocation Cert:\CurrentUser\My -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 -KeyUsage DigitalSignature -KeyExportPolicy NonExportable -NotAfter (Get-Date).AddYears(5)
}

function Export-PublicCert($cert) {
  New-Item -ItemType Directory -Force -Path $certsDir | Out-Null
  Export-Certificate -Cert $cert -FilePath $cerPath -Type CERT -Force | Out-Null
}

function Import-TrustedCert {
  if (-not (Test-Path -LiteralPath $cerPath)) { Export-PublicCert (Get-SigningCertificate) }
  # 当前用户受信任根 / 受信任发布者：certutil 以静默方式写入，不弹出确认窗口。
  foreach ($store in @('Root', 'TrustedPublisher')) {
    $log = & certutil.exe -user -addstore -f $store $cerPath 2>&1
    if ($LASTEXITCODE -ne 0) { throw "导入受信任存储 $store 失败：$($log -join ' ')" }
  }
}

function Find-SignTool {
  $cmd = Get-Command signtool.exe -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $root = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
  if (Test-Path $root) {
    $found = Get-ChildItem $root -Directory | Sort-Object Name -Descending |
      ForEach-Object { Join-Path $_.FullName 'x64\signtool.exe' } |
      Where-Object { Test-Path $_ } | Select-Object -First 1
    if ($found) { return $found }
  }
  throw '未找到 signtool.exe，请安装 Windows SDK。'
}

if ($Init) {
  $cert = Get-SigningCertificate
  Export-PublicCert $cert
  if ($Trust) { Import-TrustedCert }
  Write-Output "发布者证书：$($cert.Subject)（指纹 $($cert.Thumbprint)，有效期至 $($cert.NotAfter.ToString('yyyy-MM-dd'))）"
  Write-Output "公钥证书已导出：$cerPath"
  return
}

if ($Status) {
  $targets = @()
  if ($File) {
    $targets += $File
  } else {
    $exe = Join-Path $PSScriptRoot 'target\release\code-judge-desktop.exe'
    if (Test-Path -LiteralPath $exe) { $targets += $exe }
    $nsis = Join-Path $PSScriptRoot 'target\release\bundle\nsis'
    if (Test-Path -LiteralPath $nsis) {
      $targets += Get-ChildItem -LiteralPath $nsis -Filter 'Code Judge_*_x64-setup.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
    }
  }
  foreach ($t in $targets) {
    if (-not (Test-Path -LiteralPath $t)) { Write-Output "缺失：$t"; continue }
    $sig = Get-AuthenticodeSignature -LiteralPath $t
    $signer = if ($sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { '（无）' }
    Write-Output ("{0}`n  状态：{1}  类型：{2}`n  签名者：{3}" -f (Split-Path $t -Leaf), $sig.Status, $sig.SignatureType, $signer)
  }
  return
}

if ($Finalize) {
  # 构建收尾：Tauri 打包结束后可能把主程序恢复为未签名版本，这里补签并输出最终状态。
  $exe = Join-Path $PSScriptRoot 'target\release\code-judge-desktop.exe'
  $nsis = Join-Path $PSScriptRoot 'target\release\bundle\nsis'
  $setup = Get-ChildItem -LiteralPath $nsis -Filter 'Code Judge_*_x64-setup.exe' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
  foreach ($target in @($exe, $(if ($setup) { $setup.FullName }))) {
    if (-not $target -or -not (Test-Path -LiteralPath $target)) { continue }
    $sig = Get-AuthenticodeSignature -LiteralPath $target
    if ($sig.Status -eq 'NotSigned' -or -not $sig.SignerCertificate) {
      & $PSCommandPath -File $target
    }
  }
  & $PSCommandPath -Status
  return
}

if (-not $File) { throw '请传入 -File <待签名文件>、-Init、-Finalize 或 -Status。' }
if (-not (Test-Path -LiteralPath $File)) { throw "待签名文件不存在：$File" }

$cert = Get-SigningCertificate
Export-PublicCert $cert
if ($Trust) { Import-TrustedCert }
$signtool = Find-SignTool
$target = (Resolve-Path -LiteralPath $File).Path
$log = Join-Path $PSScriptRoot 'target\sign.log'
New-Item -ItemType Directory -Force -Path (Split-Path $log -Parent) | Out-Null

$signed = $false
$out = @()
try {
  $out = & $signtool sign /fd SHA256 /sha1 $cert.Thumbprint /tr 'http://timestamp.digicert.com' /td SHA256 $target 2>&1
  if ($LASTEXITCODE -eq 0) { $signed = $true }
} catch { $out = @($_) }
if (-not $signed) {
  $out = & $signtool sign /fd SHA256 /sha1 $cert.Thumbprint $target 2>&1
  if ($LASTEXITCODE -eq 0) { $signed = $true }
}
$sig = Get-AuthenticodeSignature -LiteralPath $target
Add-Content -LiteralPath $log -Encoding UTF8 -Value ("{0} {1} => {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $target, $sig.Status)
if (-not $signed) {
  Write-Error ("签名失败：{0}`n{1}" -f $target, ($out -join "`n"))
  exit 1
}
Write-Output ("已签名：{0}（状态：{1}）" -f (Split-Path $target -Leaf), $sig.Status)
