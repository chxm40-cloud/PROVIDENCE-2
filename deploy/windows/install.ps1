# Install or update providence-server as a Windows service.
# Easiest: double-click install.cmd in this folder (it asks for administrator rights).
# Or, in PowerShell as administrator:  powershell -ExecutionPolicy Bypass -File .\install.ps1
#
# Puts the program in "C:\Program Files\Providence Server", the data in
# C:\ProgramData\Providence, starts it with Windows, restarts it if it stops, opens TCP
# port 7741 for private and domain networks and keeps the PC from going to sleep.
$ErrorActionPreference = 'Stop'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'Run this as administrator (double-click install.cmd).' -ForegroundColor Red
    exit 1
}

$name = 'ProvidenceServer'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$src = Join-Path $here 'providence-server.exe'
if (-not (Test-Path $src)) { Write-Host "providence-server.exe not found next to this script." -ForegroundColor Red; exit 1 }

$dest = Join-Path $env:ProgramFiles 'Providence Server'
$data = Join-Path $env:ProgramData 'Providence'
$exe = Join-Path $dest 'providence-server.exe'

$svc = Get-Service -Name $name -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -ne 'Stopped') {
    Write-Host 'Stopping the running server...'
    Stop-Service -Name $name -Force
    (Get-Service -Name $name).WaitForStatus('Stopped', '00:00:30')
}

New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item -Force $src $exe
foreach ($f in 'uninstall.ps1', 'uninstall.cmd') { if (Test-Path (Join-Path $here $f)) { Copy-Item -Force (Join-Path $here $f) $dest } }

# Data (database, token, backups, log): only the system and administrators can read it.
if (-not (Test-Path $data)) {
    New-Item -ItemType Directory -Force -Path $data | Out-Null
    & icacls $data /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
}

$bin = "`"$exe`" service --data `"$data`""
if ($svc) {
    & sc.exe config $name binPath= $bin start= auto | Out-Null
} else {
    New-Service -Name $name -BinaryPathName $bin -DisplayName 'PROVIDENCE Server' -StartupType Automatic `
        -Description 'PROVIDENCE shared database and sync for the desktop apps (port 7741).' | Out-Null
}
# Restart after 5 s if it stops unexpectedly (count resets daily).
& sc.exe failure $name reset= 86400 actions= restart/5000/restart/5000/restart/60000 | Out-Null

if (-not (Get-NetFirewallRule -DisplayName 'PROVIDENCE Server' -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName 'PROVIDENCE Server' -Direction Inbound -Protocol TCP -LocalPort 7741 `
        -Action Allow -Profile Domain, Private | Out-Null
}

# A server that sleeps can't sync. Never sleep while on mains power.
& powercfg /change standby-timeout-ac 0 | Out-Null
& powercfg /change hibernate-timeout-ac 0 | Out-Null

Start-Service -Name $name
Start-Sleep -Seconds 2
try {
    $health = Invoke-RestMethod -Uri 'http://localhost:7741/api/health' -TimeoutSec 5
    $ok = $true
} catch { $ok = $false }

$token = & $exe token --data $data
$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.InterfaceAlias -notmatch 'Loopback|vEthernet' -and $_.IPAddress -notlike '169.254.*' } |
    Select-Object -ExpandProperty IPAddress

Write-Host ''
if ($ok) { Write-Host 'PROVIDENCE server is running.' -ForegroundColor Green }
else { Write-Host "The service was installed but doesn't answer yet. See $data\server.log" -ForegroundColor Yellow }
foreach ($ip in $ips) { Write-Host "  Address:      http://${ip}:7741" }
Write-Host "  Access token: $token"
Write-Host "  Data:         $data"
Write-Host "  Log:          $data\server.log"
Write-Host ''
Write-Host 'In the desktop app: Settings -> Server, enter the address and the token.'
Write-Host "If Windows calls this network 'Public', set it to Private, or other PCs can't connect."
