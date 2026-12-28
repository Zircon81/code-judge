# Print the PIDs of this project's server processes, one per line.
#
# Pure ASCII on purpose: PowerShell decodes .ps1 files with the system
# ANSI codepage (GBK here), so any UTF-8 Chinese would come out as
# garbage and often break parsing.
#
# Matching is done on the command line rather than the port, because
# start.bat accepts a port argument (start.bat 8080) and the default
# 4567 is not guaranteed.

$procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'server[\\/]index\.js' }

if ($procs) {
    foreach ($p in $procs) { $p.ProcessId }
}
