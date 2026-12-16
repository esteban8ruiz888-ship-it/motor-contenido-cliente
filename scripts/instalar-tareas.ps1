# Crea las tres tareas automaticas en el Programador de tareas de Windows, con las rutas de este computador:
#   daily (7:00 a. m.), metrics (cada 4 horas) y panel (al iniciar sesion, siempre encendido).
# Uso: powershell -ExecutionPolicy Bypass -File scripts\instalar-tareas.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$logs = Join-Path $env:LOCALAPPDATA 'motor-contenido\logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null

function New-MotorTask($name, $script, $trigger, $settings) {
  $log = Join-Path $logs "$name.log"
  $q = { param($s) $s.Replace("'", "''") }
  $cmd = "& '$(& $q "$root\scripts\$script")' '$(& $q $log)'"
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command `"$cmd`"" -WorkingDirectory $root
  Register-ScheduledTask -TaskName "MotorContenido-$name" -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Write-Host "[OK] MotorContenido-$name creada"
}

$base = @{ StartWhenAvailable = $true; AllowStartIfOnBatteries = $true; DontStopIfGoingOnBatteries = $true; WakeToRun = $true }
New-MotorTask 'daily' 'daily.ps1' (New-ScheduledTaskTrigger -Daily -At 7:00am) (New-ScheduledTaskSettingsSet @base -ExecutionTimeLimit (New-TimeSpan -Hours 2))
$every4h = New-ScheduledTaskTrigger -Once -At (Get-Date).Date.AddMinutes(5) -RepetitionInterval (New-TimeSpan -Hours 4) -RepetitionDuration ([TimeSpan]::FromDays(3650))
New-MotorTask 'metrics' 'metrics.ps1' $every4h (New-ScheduledTaskSettingsSet @base -ExecutionTimeLimit (New-TimeSpan -Minutes 30))
$panelSettings = New-ScheduledTaskSettingsSet @base -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
New-MotorTask 'panel' 'panel.ps1' (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME) $panelSettings
Stop-ScheduledTask -TaskName 'MotorContenido-panel' -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName 'MotorContenido-panel'
Write-Host "Logs en $logs"
