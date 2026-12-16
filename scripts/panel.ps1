# Panel siempre encendido. Solo escucha en 127.0.0.1 y en la red privada de Tailscale, nunca en internet.
param([string]$Log = '')
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$OutputEncoding = [Console]::OutputEncoding
Set-Location (Split-Path -Parent $PSScriptRoot)
# Con -Log, todo lo que sale (incluidos los errores) se agrega al log en UTF-8.
if ($Log -ne '') { & $PSCommandPath *>&1 | Out-File -FilePath $Log -Append -Encoding utf8; exit }
for ($i = 0; $i -lt 24; $i++) {
  if (-not (Get-Command tailscale -ErrorAction SilentlyContinue)) { break }
  tailscale ip -4 *> $null; if ($LASTEXITCODE -eq 0) { break }
  Start-Sleep -Seconds 5
}
Write-Output "===== $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') panel ====="
node --env-file-if-exists=.env src/cli/panel.ts --tailnet
