# Guarda un secreto en .env sin mostrarlo en pantalla ni en el historial (Windows).
# Uso: powershell -ExecutionPolicy Bypass -File scripts\set-secret.ps1 NOMBRE_VARIABLE
param([Parameter(Mandatory = $true)][string]$Name)
$ErrorActionPreference = 'Stop'
if ($Name -notmatch '^[A-Z][A-Z0-9_]*$') { Write-Host "Nombre no valido: $Name"; exit 1 }
$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root '.env'
$secure = Read-Host "Pega el valor de $Name y Enter (no se vera)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $value = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
if ([string]::IsNullOrWhiteSpace($value)) { Write-Host 'No pegaste nada. No cambie nada.'; exit 1 }
$lines = @()
if (Test-Path $envFile) { $lines = @([IO.File]::ReadAllLines($envFile) | Where-Object { $_ -notmatch "^$Name=" }) }
$lines += "$Name=$($value.Trim())"
[IO.File]::WriteAllLines($envFile, [string[]]$lines, (New-Object Text.UTF8Encoding($false)))
# Solo tu usuario puede leer el archivo.
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
icacls $envFile /inheritance:r /grant:r "*$($sid):(M)" | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Host 'La clave quedo guardada, pero no pude restringir los permisos de .env.'; exit 1 }
Remove-Variable value
Write-Host "OK: $Name guardado en .env"
