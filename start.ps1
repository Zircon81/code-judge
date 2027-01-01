<#
.SYNOPSIS
    程序设计判题平台 启动器。

.DESCRIPTION
    启动前逐项检查运行环境，任一硬性条件不满足就明确报错退出，而不是让服务
    起来一半再失败。

    默认只监听 127.0.0.1（仅本机可访问）。加 -Lan 改为监听所有网卡，同网段
    设备可以用 http://<本机IP>:<端口>/ 打开 —— 同网段设备可访问服务。提交代码需要登录。

.PARAMETER Port
    监听端口，局域网 HTTPS 默认 443，其他模式默认 4567。

.PARAMETER Lan
    开放到局域网（监听 0.0.0.0）。会尝试添加防火墙入站规则。

.PARAMETER NoBrowser
    启动后不自动打开浏览器。

.EXAMPLE
    .\start.ps1
    本机模式，默认端口，自动打开浏览器。

.EXAMPLE
    .\start.ps1 -Lan
    局域网模式，启动后打印可供别人访问的地址。

.EXAMPLE
    .\start.ps1 -Port 8080 -Lan -NoBrowser
    换端口、开局域网、不弹浏览器。
#>
[CmdletBinding()]
param(
    [ValidateRange(1, 65535)]
    [int]$Port = 4567,

    # 默认就是「局域网 + HTTPS」。下面两个开关用于退回。
    [switch]$Local,
    [switch]$NoHttps,

    # 兼容旧写法：-Lan / -Https 现在已是默认值，传了也不改变结果
    [switch]$Lan,
    [switch]$Https,

    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'

# 统一成两个布尔量，后面所有判断都读它们
$Lan = -not $Local
$Https = -not $NoHttps
if(-not $PSBoundParameters.ContainsKey('Port') -and $Lan -and $Https){$Port=443}
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$script:problems = 0

function Write-Step {
    param([string]$Mark, [string]$Text, [string]$Color = 'Gray')
    $pad = switch ($Mark) {
        'OK'   { 'Green' }
        'WARN' { 'Yellow' }
        'FAIL' { 'Red' }
        default { 'DarkGray' }
    }
    Write-Host ('  [{0}] ' -f $Mark) -ForegroundColor $pad -NoNewline
    Write-Host $Text -ForegroundColor $Color
}

function Fail {
    param([string]$Text, [string]$Fix)
    Write-Step 'FAIL' $Text
    if ($Fix) { Write-Host ('         → ' + $Fix) -ForegroundColor DarkYellow }
    $script:problems++
}

function Get-LanIp {
    # 这几个网段/网卡不能进候选列表：
    #   127.*        回环
    #   169.254.*    自动分配的 link-local，随时会变
    #   100.64/10    CGNAT / Tailscale，同网段的人根本连不上
    #   vEthernet / VMware / VirtualBox / docker  虚拟网桥，随宿主组件启停而变
    #
    # 后两类尤其关键：服务端生成证书时会跳过它们，如果这里选中它们，
    # 浏览器打开的就是一个不在证书 SAN 里的地址，直接报「不安全」。
    try {
        return Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
            Where-Object {
                $_.IPAddress -notlike '127.*' -and
                $_.IPAddress -notlike '169.254.*' -and
                $_.IPAddress -notmatch '^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.' -and
                $_.PrefixOrigin -ne 'WellKnown' -and
                $_.InterfaceAlias -notmatch 'vEthernet|VMware|VirtualBox|Loopback|docker'
            } |
            Sort-Object -Property InterfaceIndex |
            Select-Object -ExpandProperty IPAddress -Unique
    } catch {
        return @()
    }
}

function Test-IsAdmin {
    try {
        $id = [Security.Principal.WindowsIdentity]::GetCurrent()
        $p = New-Object Security.Principal.WindowsPrincipal($id)
        return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch { return $false }
}

function Get-PortOwner {
    param([int]$P)
    try {
        $conn = Get-NetTCPConnection -LocalPort $P -State Listen -ErrorAction Stop | Select-Object -First 1
        if ($conn) {
            $proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
            return ('{0}（PID {1}）' -f $proc.ProcessName, $conn.OwningProcess)
        }
    } catch {
        $line = netstat -ano -p TCP 2>$null | Select-String -Pattern (':' + $P + '\s') | Select-Object -First 1
        if ($line) {
            $parts = ($line.Line -split '\s+') | Where-Object { $_ }
            $procId = $parts[-1]
            $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
            return ('{0}（PID {1}）' -f $proc.ProcessName, $procId)
        }
    }
    return $null
}

# ---------------------------------------------------------------- 标题
$mode = if ($Lan) { '局域网模式' } else { '本机模式' }
$scheme = if ($Https) { 'https' } else { 'http' }
Write-Host ''
Write-Host '  程序设计判题平台' -ForegroundColor Cyan
Write-Host ('  启动检查  ·  ' + $mode + ($(if ($Https) { '  ·  HTTPS' } else { '' })) + '  ·  端口 ' + $Port) -ForegroundColor DarkGray
Write-Host ('  ' + ('─' * 56)) -ForegroundColor DarkGray

# ---------------------------------------------------------------- Node
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    Fail '未找到 Node.js' '安装 LTS 版本：https://nodejs.org/'
} else {
    $nodeVer = (& node --version).Trim()
    $major = 0
    if ($nodeVer -match '^v(\d+)') { $major = [int]$Matches[1] }
    if ($major -lt 18) {
        Fail ("Node.js 版本过低：$nodeVer，需要 18 或以上") '升级 Node.js 后重试'
    } else {
        Write-Step 'OK' ("Node.js  " + $nodeVer)
    }
}

# ---------------------------------------------------------------- 依赖与前端产物
# 这两样缺了服务会直接崩（模块找不到 / 编辑器 404），
# 但报错信息看不出该做什么，所以启动前先查。
$nm = Join-Path $root 'node_modules'
if (-not (Test-Path $nm)) {
    Write-Step 'INFO' '首次运行，正在安装依赖...'
    Push-Location $root
    try {
        & npm install --no-audit --no-fund --loglevel=error
        if ($LASTEXITCODE -ne 0) {
            Fail '依赖安装失败' '检查网络后手动执行：npm install'
        } else {
            Write-Step 'OK' '依赖已安装'
        }
    } finally {
        Pop-Location
    }
} else {
    Write-Step 'OK' '依赖已就绪'
}

$cmBundle = Join-Path $root 'public/vendor/codemirror.js'
if (Test-Path $cmBundle) {
    Write-Step 'OK' '编辑器资源已就绪'
} else {
    Write-Step 'WARN' '缺少 public/vendor/codemirror.js，编辑器退回内置版本' 'Yellow'
    Write-Host '         需要完整编辑器时执行：npm run build:vendor' -ForegroundColor DarkGray
}

# ---------------------------------------------------------------- Python
$pyVer = $null
$pyCmd = $null
foreach ($c in @('python', 'python3', 'py')) {
    if (Get-Command $c -ErrorAction SilentlyContinue) {
        try {
            $v = (& $c --version 2>&1 | Select-Object -First 1)
            if ($LASTEXITCODE -eq 0 -and $v) { $pyVer = "$v"; $pyCmd = $c; break }
        } catch { }
    }
}
if ($pyVer) {
    Write-Step 'OK' ("Python   " + $pyVer + "（" + $pyCmd + "）")
} else {
    Write-Step 'WARN' 'Python   未找到 —— 可在浏览器自测 Python 公开样例（需加载 Pyodide）' 'Yellow'
}

# ---------------------------------------------------------------- 判题隔离
# 用容器还是直接跑，决定能不能放开到多人网络，必须在启动前说清楚。
$script:dockerOk = $false
$dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
if (-not $dockerCmd) {
    Write-Step 'WARN' 'Docker 未安装 —— Python 使用进程内沙箱' 'Yellow'
    Write-Host '         C/C++ 服务端执行需要 Docker 和判题镜像' -ForegroundColor DarkGray
    Write-Host '         启用容器隔离：https://www.docker.com/products/docker-desktop/' -ForegroundColor DarkGray
} else {
    # CLI 装了不等于能用：Docker Desktop 没启动时 daemon 是断的，必须真问一次
    $dkVer = $null
    try { $dkVer = (& docker info --format '{{.ServerVersion}}' 2>$null) } catch { $dkVer = $null }

    if (-not $dkVer) {
        # 装了没跑：尝试拉起。用户点开这个脚本是要「一键启动」，
        # 让他自己去任务栏找 Docker Desktop 图标就谈不上「一键」了。
        $dkExe = @(
            (Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'),
            (Join-Path $env:LOCALAPPDATA 'Docker\Docker Desktop.exe')
        ) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

        if ($dkExe) {
            Write-Step 'INFO' 'Docker 未运行，正在启动 Docker Desktop...'

            try {
                Start-Process -FilePath $dkExe -ErrorAction Stop | Out-Null

                # 最多等 60 秒。首次启动要拉 WSL 后端，实测 20–40 秒。
                Write-Host '         等待 daemon 就绪（最多 60 秒）...' -ForegroundColor DarkGray
                for ($i = 0; $i -lt 30; $i++) {
                    Start-Sleep -Seconds 2
                    try { $dkVer = (& docker info --format '{{.ServerVersion}}' 2>$null) } catch { $dkVer = $null }
                    if ($dkVer) { break }
                }
            } catch {
                $dkVer = $null
            }
        }

        if (-not $dkVer) {
            Write-Step 'WARN' 'Docker 未能就绪 —— Python 使用进程内沙箱' 'Yellow'
            Write-Host '         C/C++ 服务端执行需要 Docker 和判题镜像' -ForegroundColor DarkGray
            Write-Host '         服务启动后手动打开 Docker，下一次判题会自动切回容器' -ForegroundColor DarkGray
        }
    }

    if ($dkVer) {
        $script:dockerOk = $true
        Write-Step 'OK' ("Docker   daemon " + $dkVer.Trim() + "（判题在容器内执行）")

        $pyTarget = "$($env:PYEXAM_PYTHON_VERSION)".Trim()
        if (-not $pyTarget) {
            $versionFile = Join-Path $PSScriptRoot '.python-version'
            if (Test-Path -LiteralPath $versionFile) {
                $pyTarget = "$(Get-Content -LiteralPath $versionFile -ErrorAction SilentlyContinue | Select-Object -First 1)".Trim()
            }
        }
        if ($pyTarget -match '^(\d+)\.(\d+)(?:\.\d+)?$') { $pyTarget = "$($Matches[1]).$($Matches[2])" }
        else { throw "Python 版本配置无效：请设置 PYEXAM_PYTHON_VERSION 或在 .python-version 写入主次版本号" }
        $dockerHub = if ($env:PYEXAM_DOCKER_HUB) { $env:PYEXAM_DOCKER_HUB } else { 'docker.m.daocloud.io/library' }
        $img = if ($env:PYEXAM_DOCKER_PY_IMAGE) { $env:PYEXAM_DOCKER_PY_IMAGE } else { "$dockerHub/python:$pyTarget-alpine" }
        $cImg = if ($env:PYEXAM_DOCKER_C_IMAGE) { $env:PYEXAM_DOCKER_C_IMAGE } else { "$dockerHub/gcc:13" }
        $hasImg = $false
        try {
            & docker image inspect $img *> $null
            $hasImg = ($LASTEXITCODE -eq 0)
        } catch { $hasImg = $false }

        if ($hasImg) {
            Write-Step 'OK' '判题镜像已就绪'
        } else {
            Write-Step 'INFO' '判题镜像尚未拉取（首次判题会提示拉取命令）'
            Write-Host ('         docker pull ' + $img) -ForegroundColor DarkGray
            Write-Host ('         docker pull ' + $cImg) -ForegroundColor DarkGray
        }
    }
}

# ---------------------------------------------------------------- 关键文件
$required = @('server/index.js', 'server/judge.js', 'server/store.js', 'public/index.html', 'data/questions.json')
$missing = @()
foreach ($f in $required) {
    if (-not (Test-Path (Join-Path $root $f))) { $missing += $f }
}
if ($missing.Count) {
    Fail ('缺少关键文件：' + ($missing -join ', ')) '确认没有把目录拆开移动'
} else {
    Write-Step 'OK' ("关键文件 齐全（" + $required.Count + " 项）")
}

if (-not (Test-Path (Join-Path $root 'data/solutions.json'))) {
    Write-Step 'WARN' 'data/solutions.json 不存在 —— 参考答案将不可用' 'Yellow'
}

# ---------------------------------------------------------------- 端口
$owner = Get-PortOwner -P $Port
if ($owner) {
    Fail ("端口 $Port 已被 $owner 占用") ("换端口：.\start.ps1 -Port " + ($Port + 1))
} else {
    Write-Step 'OK' ("端口 $Port 空闲")
}

# ---------------------------------------------------------------- 局域网
$lanIps = @()
if ($Lan) {
    $lanIps = @(Get-LanIp)
    if (-not $lanIps.Count) {
        Write-Step 'WARN' '没有检测到局域网地址 —— 可能未连接网络，局域网内仍无法访问' 'Yellow'
    } else {
        Write-Step 'OK' ('局域网地址 ' + ($lanIps -join ', '))
    }

    $ruleName = "Code Judge (TCP $Port)"
    $hasRule = $null
    try {
        $hasRule = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
    } catch { }

    if ($hasRule) {
        Write-Step 'OK' ("防火墙规则已存在：$ruleName")
    } elseif (Test-IsAdmin) {
        try {
            New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Action Allow `
                -Protocol TCP -LocalPort $Port -Profile Private -ErrorAction Stop | Out-Null
            Write-Step 'OK' ("已添加防火墙入站规则：$ruleName（仅专用网络）")
        } catch {
            Write-Step 'WARN' ('添加防火墙规则失败：' + $_.Exception.Message) 'Yellow'
        }
    } else {
        Write-Step 'WARN' ("未添加防火墙入站规则（需要管理员权限）") 'Yellow'
        Write-Host '         若局域网内其他设备连不上，用管理员 PowerShell 执行：' -ForegroundColor DarkYellow
        Write-Host ('         New-NetFirewallRule -DisplayName "' + $ruleName + '" -Direction Inbound -Action Allow -Protocol TCP -LocalPort ' + $Port) -ForegroundColor DarkGray
    }
}

Write-Host ('  ' + ('─' * 56)) -ForegroundColor DarkGray

if ($script:problems -gt 0) {
    Write-Host ''
    Write-Host ('  启动中止：有 ' + $script:problems + ' 项检查未通过。') -ForegroundColor Red
    Write-Host ''
    exit 1
}

# ---------------------------------------------------------------- 启动
Write-Host ''
Write-Host ('  本机     ' + $scheme + '://127.0.0.1:' + $Port + '/') -ForegroundColor Green
if ($Lan -and $lanIps.Count) {
    foreach ($ip in $lanIps) {
        Write-Host ('  局域网   ' + $scheme + '://' + $ip + ':' + $Port + '/') -ForegroundColor Green
    }
}
if ($Https) {
    Write-Host ''
    Write-Host '  HTTPS 说明：' -ForegroundColor Yellow
    Write-Host '    · 证书是自签的，浏览器首次打开会提示「不安全」，选择继续即可' -ForegroundColor DarkYellow
    Write-Host '    · 想彻底去掉提示：双击 data\certs\server.cer，装到「受信任的根证书颁发机构」' -ForegroundColor DarkYellow
    Write-Host '    · 证书首次生成需要几秒，之后会自动复用' -ForegroundColor DarkYellow
}
if ($Lan) {
    Write-Host ''
    Write-Host '  局域网模式的边界：' -ForegroundColor Yellow
    Write-Host '    · 同网段设备可以访问，提交代码需要登录' -ForegroundColor DarkYellow

    # 隔离方式不同，提示也不同 —— 不能一律说「没有容器隔离」
    if ($script:dockerOk) {
        Write-Host '    · 提交的代码在 Docker 容器内执行：无网络 / 只读 / 内存与进程数限额' -ForegroundColor DarkYellow
    } else {
        Write-Host '    · Python 使用进程内沙箱，C/C++ 仅支持浏览器样例自测' -ForegroundColor DarkYellow
    }

    Write-Host '    · 只在学校、家里这类可信网络中开启，不要映射到公网' -ForegroundColor DarkYellow
}
Write-Host ''
Write-Host '  停止：Ctrl+C' -ForegroundColor DarkGray
Write-Host ''

# 浏览器打开的地址：优先真实局域网 IP，让别人看到的地址与本机一致。
# 排除 100.64/10（CGNAT，Tailscale 之类）——那类地址同网段的人根本访问不到。
$preferred = $lanIps | Where-Object { $_ -notmatch '^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.' } | Select-Object -First 1
if (-not $preferred -and $lanIps.Count) { $preferred = $lanIps[0] }
$openHost = if ($Lan -and $preferred) { $preferred } else { '127.0.0.1' }
$openUrl = $scheme + '://' + $openHost + ':' + $Port + '/'

if ($NoBrowser) {
    Write-Host ('  将打开   ' + $openUrl) -ForegroundColor DarkGray
} else {
    # 优先用服务端写好的 data/net.json。
    # 脚本自己算「哪个地址算局域网入口」迟早会和服务端的证书 SAN 不一致，
    # 那就会打开一个证书里没有的地址，浏览器报「名称不匹配」。
    # 等不到就退回脚本算的结果。
    $projDir = (Get-Location).Path
    Start-Job -ScriptBlock {
        param($fallback, $dir)
        for ($i = 0; $i -lt 40; $i++) {
            $p = Join-Path $dir 'data\net.json'
            if (Test-Path $p) {
                $u = $null
                try { $u = (Get-Content $p -Raw | ConvertFrom-Json).openUrl } catch { $u = $null }
                if ($u) {
                    try { Start-Process $u; return } catch { }
                }
            }
            Start-Sleep -Milliseconds 250
        }
        try { Start-Process $fallback } catch { }
    } -ArgumentList $openUrl, $projDir | Out-Null
}

$env:PORT = "$Port"
$env:HOST = if ($Lan) { '0.0.0.0' } else { '127.0.0.1' }
$env:HTTPS = if ($Https) { '1' } else { '0' }
$env:PYEXAM_LOCAL_DNS = if ($Lan -and $Https -and $Port -eq 443) { '1' } else { '0' }

# 服务端日志是 UTF-8，而控制台默认是 GBK 代码页，不切会显示成乱码。
# 只影响子进程输出的解码方式，本脚本自己用 Write-Host 输出的中文不受影响。
try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $env:PYTHONIOENCODING = 'utf-8'
} catch { }

try {
    node server/index.js
    exit $LASTEXITCODE
} catch {
    Write-Host ''
    Write-Host ('  启动失败：' + $_.Exception.Message) -ForegroundColor Red
    Write-Host ''
    exit 1
}
