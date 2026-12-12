# Registers a logon task so the clinic API starts with Windows.
# Review this script, then run it from PowerShell on the admin PC.
# It is not run by npm setup.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$server = Join-Path $root 'backend'
$node = (Get-Command node).Source
$action = New-ScheduledTaskAction -Execute $node -Argument 'src/server.js' -WorkingDirectory $server
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
Register-ScheduledTask -TaskName 'DentalClinicPOS' -Action $action -Trigger $trigger -Description 'Dental Clinic POS API and SQLite database' -Force
Write-Output "DentalClinicPOS will start at logon for $env:USERNAME"
