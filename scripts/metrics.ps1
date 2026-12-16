# Metricas cada 4 horas. Solo usa la API de Instagram: no gasta Apify ni llamadas a Claude.
param([string]$Log = '')
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$OutputEncoding = [Console]::OutputEncoding
Set-Location (Split-Path -Parent $PSScriptRoot)
# Con -Log, todo lo que sale (incluidos los errores) se agrega al log en UTF-8.
if ($Log -ne '') { & $PSCommandPath *>&1 | Out-File -FilePath $Log -Append -Encoding utf8; exit }
Write-Output "===== $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') metricas ====="
pnpm -s metrics; if ($LASTEXITCODE -ne 0) { Write-Output '!!! pnpm metrics termino con error' }
