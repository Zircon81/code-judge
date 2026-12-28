param(
    [string]$Studio = 'D:/DevEco Studio',
    [switch]$Install,
    [string]$Device = ''
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (!(Test-Path $Studio)) { throw "未找到 DevEco Studio：$Studio，请用 -Studio 指定安装目录。" }
$env:DEVECO_SDK_HOME = Join-Path $Studio 'sdk'
$env:Path = "$Studio\tools\node;$Studio\tools\ohpm\bin;$env:Path"

# 将 DevEco Studio 自带的 hvigor 链接到项目 node_modules，供命令行构建使用
$modules = Join-Path $PSScriptRoot 'node_modules'
$env:NODE_PATH = $modules
New-Item -ItemType Directory -Force "$modules\@ohos" | Out-Null
foreach ($name in 'hvigor','hvigor-ohos-plugin') {
    if (!(Test-Path "$modules\@ohos\$name")) {
        New-Item -ItemType Junction -Path "$modules\@ohos\$name" -Target "$Studio\tools\hvigor\$name" | Out-Null
    }
}

# 构建前同步三端内置离线工作台到 rawfile（安装包内置，无须联网加载）。
& node (Join-Path $PSScriptRoot '..\..\tools\build-client-bundles.mjs')
if ($LASTEXITCODE -ne 0) { throw '生成内置离线工作台失败' }

# 把判题服务的局域网 CA 证书打包进 rawfile，供 WebView 信任本地 HTTPS 证书
$ca = [IO.File]::ReadAllBytes((Resolve-Path '..\..\data\certs\ca.cer'))
$raw = 'entry\src\main\resources\rawfile'
New-Item -ItemType Directory -Force $raw | Out-Null
$base64 = [Convert]::ToBase64String($ca, [Base64FormattingOptions]::InsertLineBreaks)
[IO.File]::WriteAllText((Join-Path $PSScriptRoot "$raw\judge_ca.pem"), "-----BEGIN CERTIFICATE-----`n$base64`n-----END CERTIFICATE-----`n")

# 构建并签名（签名材料见 build-profile.json5 的 signingConfigs）
$node = Join-Path $Studio 'tools\node\node.exe'
$hvigor = Join-Path $Studio 'tools\hvigor\hvigor\bin\hvigor.js'
$ErrorActionPreference = 'Continue'
$output = & $node $hvigor --mode module -p product=default -p module=entry@default assembleHap --no-daemon 2>&1
$code = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
$output | ForEach-Object { "$_" }
if ($code -ne 0) { throw "hvigor 构建失败（退出码 $code）" }

$hap = Join-Path $PSScriptRoot 'entry\build\default\outputs\default\entry-default-signed.hap'
if (!(Test-Path $hap)) { throw '构建完成但未找到签名后的 HAP，请检查 build-profile.json5 中的 signingConfig。' }
Write-Host "已生成签名 HAP：$hap"

if ($Install) {
    $hdc = Join-Path $Studio 'sdk\default\openharmony\toolchains\hdc.exe'
    $targets = @(& $hdc list targets | Where-Object { $_ -and $_ -notmatch 'Empty' })
    if ($targets.Count -eq 0) { throw '未检测到已连接的鸿蒙设备或模拟器（hdc list targets 为空）。' }
    $target = if ($Device) { $Device } else { $targets[0] }
    $out = & $hdc -t $target install -r $hap 2>&1
    $out | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ne 0 -or ($out -join "`n") -notmatch 'successfully') { throw "安装失败（设备 $target）。" }
    Write-Host "已安装到设备：$target"
}
