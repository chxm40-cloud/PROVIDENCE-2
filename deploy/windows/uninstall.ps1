# Remove the providence-server Windows service and program files. The data in
# C:\ProgramData\Providence (database, token, backups) is kept; delete it yourself if
# you really want it gone.
$ErrorActionPreference = 'Stop'
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'Run this as administrator (double-click uninstall.cmd).' -ForegroundColor Red
    exit 1
}
$name = 'ProvidenceServer'
if (Get-Service -Name $name -ErrorAction SilentlyContinue) {
    Stop-Service -Name $name -Force -ErrorAction SilentlyContinue
    & sc.exe delete $name | Out-Null
}
Get-NetFirewallRule -DisplayName 'PROVIDENCE Server' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
$dest = Join-Path $env:ProgramFiles 'Providence Server'
# This script may be running from that folder: remove the program, leave the folder.
Remove-Item -Force (Join-Path $dest 'providence-server.exe') -ErrorAction SilentlyContinue
Write-Host "PROVIDENCE server removed. Data kept in $(Join-Path $env:ProgramData 'Providence')." -ForegroundColor Green
