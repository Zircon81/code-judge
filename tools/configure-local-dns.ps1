param([switch]$Remove, [switch]$ProxyOnly, [switch]$LanFirewall, [int]$WatchProxyParent = 0)
$ErrorActionPreference='Stop'
$name='Code Judge Local DNS'
$domain='code-judge.com'
function Set-CodeJudgeProxyBypass {
    $key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    $existing=(Get-ItemProperty -LiteralPath $key -ErrorAction Stop).ProxyOverride
    $entries=@($existing -split ';' | Where-Object { $_.Trim() })
    if($entries -contains $domain){return}
    Set-ItemProperty -LiteralPath $key -Name ProxyOverride -Value (($entries + $domain) -join ';')
    if(-not ('CodeJudgeProxyRefresh' -as [type])) {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class CodeJudgeProxyRefresh {
    [DllImport("wininet.dll")] public static extern bool InternetSetOption(IntPtr h, int option, IntPtr buffer, int length);
}
"@
    }
    [void][CodeJudgeProxyRefresh]::InternetSetOption([IntPtr]::Zero,39,[IntPtr]::Zero,0)
    [void][CodeJudgeProxyRefresh]::InternetSetOption([IntPtr]::Zero,37,[IntPtr]::Zero,0)
}
if($WatchProxyParent -gt 0){
    $parent=[Diagnostics.Process]::GetProcessById($WatchProxyParent)
    while(-not $parent.HasExited){
        try{Set-CodeJudgeProxyBypass}catch{Write-Warning $_.Exception.Message}
        Start-Sleep -Seconds 3
    }
    exit
}
if($ProxyOnly){Set-CodeJudgeProxyBypass; exit}
function Set-CodeJudgeLanFirewall {
    $principal=New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    if(-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw '配置局域网防火墙需要管理员 PowerShell。'}
    $node=(Get-Command node.exe -ErrorAction Stop).Source
    $definitions=@(
        @{Name='CodeJudge-LAN-HTTPS'; Protocol='TCP'; Ports=@('443')},
        @{Name='CodeJudge-LAN-Client-Download'; Protocol='TCP'; Ports=@('8080')},
        @{Name='CodeJudge-LAN-DNS-TCP'; Protocol='TCP'; Ports=@('53')},
        @{Name='CodeJudge-LAN-DNS-UDP'; Protocol='UDP'; Ports=@('53')}
    )
    foreach($definition in $definitions){
        $rule=Get-NetFirewallRule -Name $definition.Name -ErrorAction SilentlyContinue
        if($rule){
            Set-NetFirewallRule -Name $definition.Name -Enabled True -Direction Inbound -Action Allow -Profile Any -Program $node -Protocol $definition.Protocol -LocalPort $definition.Ports -RemoteAddress LocalSubnet -ErrorAction Stop | Out-Null
        }else{
            New-NetFirewallRule -Name $definition.Name -DisplayName $definition.Name -Enabled True -Direction Inbound -Action Allow -Profile Any -Program $node -Protocol $definition.Protocol -LocalPort $definition.Ports -RemoteAddress LocalSubnet -ErrorAction Stop | Out-Null
        }
        if(-not (Get-NetFirewallRule -Name $definition.Name -ErrorAction Stop)){throw ('防火墙规则未创建：'+$definition.Name)}
    }
}

$rules=@(Get-DnsClientNrptRule | Where-Object {$_.DisplayName -eq $name})
if($Remove){foreach($rule in $rules){Remove-DnsClientNrptRule -Name $rule.Name -Confirm:$false};if($LanFirewall){Get-NetFirewallRule -Name 'CodeJudge-LAN-*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule};Clear-DnsClientCache;Write-Host '已移除 Code Judge 专用 DNS 规则。';exit}
$conflicts=@(Get-DnsClientNrptRule | Where-Object {$_.DisplayName -ne $name -and $_.Namespace -contains $domain})
if($conflicts.Count){throw '已有同名 DNS 规则，请先检查系统配置。'}
if(-not $rules.Count){Add-DnsClientNrptRule -Namespace $domain -NameServers '127.0.0.1' -DisplayName $name -Comment 'Code Judge local-only exact domain' | Out-Null}
Set-CodeJudgeProxyBypass
if($LanFirewall){Set-CodeJudgeLanFirewall;Write-Host '已配置仅同网段可访问的 HTTPS、手机客户端下载（TCP 8080）和 DNS 防火墙规则。'}
Clear-DnsClientCache
Write-Host '已配置 code-judge.com 专用本地 DNS；其他域名保留原解析规则。'
Write-Host '已配置当前用户的固定域名代理直连规则。'
Write-Host '启动 start.bat 后访问 https://code-judge.com/'
