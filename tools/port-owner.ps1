# Report which process is listening on a TCP port.
#
# Usage:  powershell -File tools/port-owner.ps1 -Port 4567
# Output: "PID|ProcessName" on success, nothing if the port is free.
#
# Pure ASCII on purpose: PowerShell decodes .ps1 with the system ANSI
# codepage (GBK here), so UTF-8 Chinese would come out as garbage and
# often break parsing.

param([int]$Port = 4567)

# Deliberately NOT using -State Listen.
# On this machine (Windows PowerShell 5.1) that parameter silently
# returns nothing, and the State property comes back empty even though
# the connection exists -- which made this script report "port free"
# while a process was clearly holding it.
#
# Instead: take whatever rows exist for the port, prefer one with a
# real owner, and report that.
$conns = Get-NetTCPConnection -LocalPort $Port -ErrorAction SilentlyContinue

if (-not $conns) { return }

$conn = $conns |
    Where-Object { $_.OwningProcess -gt 0 } |
    Select-Object -First 1

if (-not $conn) { return }

$procId = $conn.OwningProcess
$name = 'unknown'
try {
    $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($proc) { $name = $proc.ProcessName }
} catch {
    # Access denied on system processes -- still report the PID.
}

Write-Output ("{0}|{1}" -f $procId, $name)
