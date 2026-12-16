# Corrida diaria (el Programador de tareas de Windows la ejecuta cada manana).
# Cada paso corre aunque el anterior falle, para que un error de un servicio no frene todo.
param([string]$Log = '')
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$OutputEncoding = [Console]::OutputEncoding
Set-Location (Split-Path -Parent $PSScriptRoot)
# Con -Log, todo lo que sale (incluidos los errores) se agrega al log en UTF-8.
if ($Log -ne '') { & $PSCommandPath *>&1 | Out-File -FilePath $Log -Append -Encoding utf8; exit }
Write-Output "===== $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') corrida diaria ====="
Write-Output '--- 1/3 radar, clasificacion, plan, guiones, leads y aviso'
pnpm -s daily --per-day 3 --posts 12; if ($LASTEXITCODE -ne 0) { Write-Output '!!! pnpm daily termino con error' }
Write-Output '--- 2/3 metricas de tus posts'
pnpm -s metrics; if ($LASTEXITCODE -ne 0) { Write-Output '!!! pnpm metrics termino con error' }
Write-Output '--- 3/3 aprendizaje (sin modelo: solo recalcula pesos)'
pnpm -s learn; if ($LASTEXITCODE -ne 0) { Write-Output '!!! pnpm learn termino con error' }
Write-Output "===== fin $(Get-Date -Format 'HH:mm:ss') ====="
