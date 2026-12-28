<#
  Code Judge 桌面客户端一键构建与发布校验脚本（v0.10.0）

  用法：
    powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build.ps1
        版本一致性检查 → Tauri release 构建 → 签名收尾 → 校验哈希与 Authenticode
        → 生成 SHA256SUMS.txt 与 RELEASE.json → 自动更新 快捷方式\桌面安装包.lnk
    powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build.ps1 -Clean
        构建前清理 target\release\bundle\nsis 与 target\release\nsis 旧产物
    powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build.ps1 -SkipSign
        只构建，不执行签名收尾与签名有效性强制校验
    powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build.ps1 -NoBundle
        只编译可执行文件（--no-bundle），不生成 NSIS 安装包
    powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build.ps1 -SkipShortcut
        不自动更新桌面安装包快捷方式
    powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build.ps1 -CheckOnly
        仅检查版本一致性与安装器资源完整性后退出
    powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build.ps1 -TauriCli <tauri.js 路径>
        手动指定 Tauri CLI（默认在 npm-cache/_npx 中查找，其次使用 PATH 中的 tauri）
#>
param(
  [switch]$SkipSign,
  [switch]$NoBundle,
  [switch]$Clean,
  [switch]$SkipShortcut,
  [switch]$CheckOnly,
  [string]$TauriCli
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

function Resolve-TauriCli {
  if ($TauriCli) {
    if (-not (Test-Path -LiteralPath $TauriCli)) { throw "指定的 TauriCli 不存在：$TauriCli" }
    return (Resolve-Path -LiteralPath $TauriCli).Path
  }
  $cached = Join-Path $env:LOCALAPPDATA 'npm-cache\_npx'
  if (Test-Path -LiteralPath $cached) {
    $found = Get-ChildItem -LiteralPath $cached -Directory -ErrorAction SilentlyContinue |
      ForEach-Object { Join-Path $_.FullName 'node_modules\@tauri-apps\cli\tauri.js' } |
      Where-Object { Test-Path -LiteralPath $_ } |
      Sort-Object { (Get-Item -LiteralPath $_).LastWriteTime } -Descending |
      Select-Object -First 1
    if ($found) { return $found }
  }
  $cmd = Get-Command tauri -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  throw '未找到 Tauri CLI。请传入 -TauriCli <tauri.js 路径>，或先执行 npx @tauri-apps/cli@2 --version。'
}

function Get-ProjectVersion {
  $cargo = Get-Content -LiteralPath (Join-Path $root 'Cargo.toml') -Raw -Encoding UTF8
  $conf = Get-Content -LiteralPath (Join-Path $root 'tauri.conf.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $match = [regex]::Match($cargo, '(?m)^version\s*=\s*"([^"]+)"')
  if (-not $match.Success) { throw '无法从 Cargo.toml 读取版本号' }
  $cargoVersion = $match.Groups[1].Value
  $confVersion = [string]$conf.version
  if ($cargoVersion -ne $confVersion) {
    throw "版本号不一致：Cargo.toml=$cargoVersion，tauri.conf.json=$confVersion"
  }
  return $confVersion
}

function Assert-Preflight([string]$version) {
  $required = @(
    'Cargo.toml', 'tauri.conf.json', 'build.rs',
    'nsis\installer.nsi', 'nsis\custom-pages.nsh', 'nsis\license-pages.nsh', 'nsis\hooks.nsh',
    'nsis\LICENSE.txt', 'nsis\LICENSE.zh-CN.txt', 'nsis\LICENSE.en.txt', 'nsis\VERIFY.txt',
    'nsis\make-license-pages.mjs', 'nsis\make-assets.ps1', 'nsis\make-ui.mjs', 'nsis\modern_codejudge.exe',
    'nsis\header.bmp', 'nsis\sidebar.bmp',
    'icons\icon.ico', 'ui\index.html', 'ui\app.js', 'ui\style.css'
  )
  foreach ($rel in $required) {
    $path = Join-Path $root $rel
    if (-not (Test-Path -LiteralPath $path)) { throw "缺少构建资源：desktop\$rel" }
  }
  $hdr = [IO.File]::ReadAllBytes((Join-Path $root 'nsis\header.bmp'))
  if ($hdr.Length -lt 64 -or $hdr[0] -ne 0x42 -or $hdr[1] -ne 0x4D) { throw 'nsis\header.bmp 不是有效的 BMP 位图' }
  $hdrW = [BitConverter]::ToInt32($hdr, 18); $hdrH = [BitConverter]::ToInt32($hdr, 22)
  if ($hdrW -lt 600 -or $hdrH -lt 228) { throw "nsis\header.bmp 分辨率不足：$hdrW x $hdrH（需要至少 600 x 228 高 DPI 位图）" }
  $side = [IO.File]::ReadAllBytes((Join-Path $root 'nsis\sidebar.bmp'))
  if ($side.Length -lt 64 -or $side[0] -ne 0x42 -or $side[1] -ne 0x4D) { throw 'nsis\sidebar.bmp 不是有效的 BMP 位图' }
  $sideW = [BitConverter]::ToInt32($side, 18); $sideH = [BitConverter]::ToInt32($side, 22)
  if ($sideW -lt 656 -or $sideH -lt 1256) { throw "nsis\sidebar.bmp 分辨率不足：$sideW x $sideH（需要至少 656 x 1256 高 DPI 位图）" }
  $verify = Get-Content -LiteralPath (Join-Path $root 'nsis\VERIFY.txt') -Raw -Encoding UTF8
  if ($verify -notmatch ("v" + [regex]::Escape($version))) { throw "nsis\VERIFY.txt 未更新到 v$version" }
  $license = Get-Content -LiteralPath (Join-Path $root 'nsis\LICENSE.txt') -Raw -Encoding UTF8
  if ($license -notmatch [regex]::Escape($version)) { throw "nsis\LICENSE.txt 未更新到 $version" }
  $licenseZh = Get-Content -LiteralPath (Join-Path $root 'nsis\LICENSE.zh-CN.txt') -Raw -Encoding UTF8
  $licenseEn = Get-Content -LiteralPath (Join-Path $root 'nsis\LICENSE.en.txt') -Raw -Encoding UTF8
  if ($licenseZh -notmatch [regex]::Escape($version) -or $licenseEn -notmatch [regex]::Escape($version)) {
    throw "nsis\LICENSE.zh-CN.txt / LICENSE.en.txt 未同步版本 $version"
  }
  $pages = Get-Content -LiteralPath (Join-Path $root 'nsis\license-pages.nsh') -Raw -Encoding UTF8
  if ($pages -notmatch 'CJ_LICENSE_PAGES_ZH' -or $pages -notmatch 'CJ_LICENSE_ZH_1' -or $pages -notmatch 'CJ_LICENSE_EN_1' -or $pages -notmatch 'Function CjLicenseSetText') {
    throw 'nsis\license-pages.nsh 未正确生成语言分页许可文本'
  }
  $tmpl = Get-Content -LiteralPath (Join-Path $root 'nsis\installer.nsi') -Raw -Encoding UTF8
  if ($tmpl -match 'MUI_PAGE_LICENSE' -or $tmpl -notmatch 'Page custom CjLicensePage' -or $tmpl -notmatch 'license-pages\.nsh') {
    throw 'nsis\installer.nsi 未切换为自定义只读许可协议页'
  }
  $custom = Get-Content -LiteralPath (Join-Path $root 'nsis\custom-pages.nsh') -Raw -Encoding UTF8
  if ($custom -notmatch 'CjOptionsPage' -or $custom -notmatch 'un\.CjUninstallFinishPage' -or $custom -notmatch 'Function CjLicensePage' -or $custom -notmatch 'NSD_CreateLabel') {
    throw 'nsis\custom-pages.nsh 缺少许可协议页、安装选项页或卸载完成页定义'
  }
  Write-Output "预检通过：版本 v$version，4x 高清位图、分页只读许可协议、安装/卸载向导模板与双语资源齐全。"
}

function Get-SignatureRecord([string]$path) {
  $sig = Get-AuthenticodeSignature -LiteralPath $path
  $signer = if ($sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { '' }
  return [ordered]@{ status = [string]$sig.Status; signer = $signer }
}

# 根据当前版本自动同步许可协议分页脚本、双语 LICENSE.txt 与 4x 高清位图
$licenseScript = Join-Path $root 'nsis\make-license-pages.mjs'
if (-not (Test-Path -LiteralPath $licenseScript)) { throw '缺少 nsis\make-license-pages.mjs' }
& node $licenseScript
if ($LASTEXITCODE -ne 0) { throw '生成许可协议分页脚本失败' }
$assetsScript = Join-Path $root 'nsis\make-assets.ps1'
if (-not (Test-Path -LiteralPath $assetsScript)) { throw '缺少 nsis\make-assets.ps1' }
& $assetsScript
if ($LASTEXITCODE -ne 0) { throw '生成安装器高清位图失败' }
$uiScript = Join-Path $root 'nsis\make-ui.mjs'
if (-not (Test-Path -LiteralPath $uiScript)) { throw '缺少 nsis\make-ui.mjs' }
& node $uiScript
if ($LASTEXITCODE -ne 0) { throw '生成放大版安装器界面模板失败' }

$version = Get-ProjectVersion
Assert-Preflight $version
if ($CheckOnly) { return }

$cli = Resolve-TauriCli

Push-Location -LiteralPath $root
try {
  Write-Output "Code Judge 桌面客户端 v$version 构建开始"
  if ($Clean) {
    foreach ($rel in @('target\release\bundle\nsis', 'target\release\nsis')) {
      $path = Join-Path $root $rel
      if (Test-Path -LiteralPath $path) {
        Remove-Item -LiteralPath $path -Recurse -Force
        Write-Output "已清理旧产物：$rel"
      }
    }
  }

  Write-Output "使用 Tauri CLI：$cli"
  if ([IO.Path]::GetExtension($cli) -ieq '.js') {
    if ($NoBundle) { & node $cli build --no-bundle } else { & node $cli build }
  } else {
    if ($NoBundle) { & $cli build --no-bundle } else { & $cli build }
  }
  if ($LASTEXITCODE -ne 0) { throw "Tauri 构建失败（退出码 $LASTEXITCODE）" }

  if (-not $SkipSign) {
    Write-Output '正在执行签名收尾（补签主程序并核对安装包签名）…'
    & (Join-Path $root 'sign.ps1') -Finalize
    if ($LASTEXITCODE -ne 0) { throw '代码签名收尾失败' }
  }

  $exe = Join-Path $root 'target\release\code-judge-desktop.exe'
  if (-not (Test-Path -LiteralPath $exe)) { throw "未找到桌面可执行文件：$exe" }
  $nsisDir = Join-Path $root 'target\release\bundle\nsis'
  $setup = $null
  if (-not $NoBundle -and (Test-Path -LiteralPath $nsisDir)) {
    $setup = Get-ChildItem -LiteralPath $nsisDir -Filter "Code Judge_${version}_x64-setup.exe" -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $setup) {
      $setup = Get-ChildItem -LiteralPath $nsisDir -Filter 'Code Judge_*_x64-setup.exe' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    }
  }
  if (-not $NoBundle -and -not $setup) { throw '未找到 NSIS 安装包产物' }

  $artifacts = @()
  $lines = @()
  $targets = @($exe)
  if ($setup) { $targets += $setup.FullName }
  foreach ($file in $targets) {
    $record = Get-Item -LiteralPath $file
    $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLower()
    $sig = Get-SignatureRecord $file
    if (-not $SkipSign -and $sig.status -ne 'Valid') {
      throw ("签名校验失败：{0}（状态：{1}）" -f $record.Name, $sig.status)
    }
    $lines += "$hash *$($record.Name)"
    $artifacts += [ordered]@{
      name = $record.Name
      bytes = $record.Length
      sha256 = $hash
      authenticode = $sig.status
      signer = $sig.signer
    }
    Write-Output ("产物：{0}（{1:N0} 字节）`n  SHA-256：{2}`n  签名：{3} {4}" -f $record.Name, $record.Length, $hash, $sig.status, $sig.signer)
  }

  $outputDir = if ($setup) { $setup.DirectoryName } else { Join-Path $root 'target\release' }
  $sums = Join-Path $outputDir 'SHA256SUMS.txt'
  [IO.File]::WriteAllText($sums, ($lines -join "`r`n") + "`r`n", (New-Object System.Text.UTF8Encoding($false)))
  Write-Output "校验清单：$sums"

  $manifest = [ordered]@{
    product = 'Code Judge Desktop'
    version = $version
    generatedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    channel = 'release'
    publisher = 'Zircon81'
    requirements = @('Windows 10 / 11 (x64)', 'WebView2 Runtime（安装包已内置离线运行时）')
    branding = [ordered]@{
      header = '600x228 (4x high-DPI BMP for 150x57 logical)'
      sidebar = '656x1256 (4x high-DPI BMP for 164x314 logical)'
      licensePage = 'language-specific paged static labels, selection/copy disabled'
    }
    installer = [ordered]@{
      template = 'nsis/installer.nsi'
      pages = @('欢迎', '许可协议', '安装环境检查', '安装位置', '开始菜单文件夹', '安装选项', '安装摘要', '安装', '完成', '卸载摘要', '卸载确认', '卸载完成')
      silentFlags = @('/S', '/D=', '/CJ_AUTOSTART', '/CJ_NOAUTOSTART', '/CJ_NODESKTOP', '/CJ_NOSTARTMENU', '/CJ_OFFLINE', '/CJ_NOOFFLINE')
    }
    launcherFlags = @('--minimized', '--offline', '--diagnostics', '--connect', '--no-fullscreen')
    artifacts = $artifacts
  }
  $manifestPath = Join-Path $outputDir 'RELEASE.json'
  [IO.File]::WriteAllText($manifestPath, (($manifest | ConvertTo-Json -Depth 6) + "`r`n"), (New-Object System.Text.UTF8Encoding($false)))
  Write-Output "发布清单：$manifestPath"

  if ($setup -and -not $SkipShortcut) {
    $shortcutDir = Join-Path (Split-Path $root -Parent) '快捷方式'
    if (Test-Path -LiteralPath $shortcutDir) {
      $shortcutPath = Join-Path $shortcutDir '桌面安装包.lnk'
      $shell = New-Object -ComObject WScript.Shell
      $link = $shell.CreateShortcut($shortcutPath)
      $link.TargetPath = $setup.FullName
      $link.WorkingDirectory = $setup.DirectoryName
      $link.Description = "Code Judge 桌面客户端安装包 v$version"
      $link.IconLocation = "$($setup.FullName),0"
      $link.Save()
      Write-Output "快捷方式已更新：$shortcutPath -> $($setup.FullName)"
    }
  }
  Write-Output "桌面客户端 v$version 构建完成。"
} finally {
  Pop-Location
}
