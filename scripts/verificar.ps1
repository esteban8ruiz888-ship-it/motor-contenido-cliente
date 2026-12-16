﻿# Revisa que tiene instalado este computador y que claves faltan en .env (nunca muestra los valores). Windows.
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
function Ok($t)  { Write-Host "  [OK] $t" -ForegroundColor Green }
function Bad($t) { Write-Host "  [FALTA] $t" -ForegroundColor Red }
function Opt($t) { Write-Host "  [opcional] $t" -ForegroundColor DarkGray }
function Has($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }

Write-Host 'Programas'
if (Has node) {
  $parts = (node -v).TrimStart('v').Split('.')
  $major = [int]$parts[0]; $minor = [int]$parts[1]
  if ($major -gt 22 -or ($major -eq 22 -and $minor -ge 18)) { Ok "Node $(node -v)" } else { Bad "Node $(node -v): hace falta la 22.18 o mas nueva (winget install OpenJS.NodeJS.LTS)" }
} else { Bad 'Node: no esta instalado' }
if (Has pnpm)   { Ok 'pnpm' }        else { Bad 'pnpm: no esta instalado' }
if (Has claude) {
  $src = (Get-Command claude).Source
  if ($src -match '\.(cmd|ps1)$') { Bad "Claude Code esta instalado con npm ($src). Instala el ejecutable nativo: irm https://claude.ai/install.ps1 | iex" } else { Ok 'Claude Code' }
} else { Bad 'Claude Code (comando claude): no esta instalado' }
if (Has ffmpeg) { Ok 'ffmpeg' }      else { Bad 'ffmpeg: no esta instalado (videos y publicar carruseles): winget install Gyan.FFmpeg' }
if (Has ffprobe) { Ok 'ffprobe (viene con ffmpeg)' } else { Bad 'ffprobe: no esta instalado (viene con ffmpeg): winget install Gyan.FFmpeg' }
$chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ }
if ($chrome -or $env:CHROME_PATH) { Ok 'Google Chrome' } else { Opt 'Google Chrome: opcional, para carruseles premium (winget install Google.Chrome)' }
if (Has tailscale)   { Ok 'Tailscale' }   else { Opt 'Tailscale: opcional, panel en el celular' }

# Valor de una variable: primero lo que diga .env, si no el entorno.
$envLines = if (Test-Path .env) { [IO.File]::ReadAllLines((Resolve-Path .env)) } else { @() }
function EnvVal($k) {
  $line = $envLines | Where-Object { $_ -match "^$k=" } | Select-Object -Last 1
  $v = if ($line) { ($line -replace "^$k=", '').Trim().Trim('"').Trim("'") } else { '' }
  if (-not $v) { $v = [Environment]::GetEnvironmentVariable($k) }
  return $v
}

Write-Host "`nEditor de video (obligatorio para pnpm run edit)"
$wbin = EnvVal 'WHISPER_BIN'; if (-not $wbin) { $wbin = 'whisper-cli' }
if ((Has $wbin) -or (Test-Path $wbin)) { Ok "whisper-cli (transcribe tu voz): $wbin" } else { Bad 'whisper-cli: no esta instalado. Baja whisper-cli.exe (whisper.cpp, pagina de releases en GitHub) y ponlo en el PATH o en WHISPER_BIN (ver docs/transcripcion.md)' }
$wmodel = EnvVal 'WHISPER_MODEL'; if (-not $wmodel) { $wmodel = 'data\models\ggml-base.bin' }
if (Test-Path $wmodel) {
  Ok "Modelo de voz: $wmodel"
  if ($wmodel -notmatch 'small|medium|large') { Opt 'El modelo es pequeno: los subtitulos salen menos exactos. Recomendado: ggml-small.bin (ver docs/transcripcion.md)' }
} else {
  Bad "Modelo de voz: no existe $wmodel (baja ggml-small.bin a data\models\ y pon WHISPER_MODEL=data/models/ggml-small.bin en .env; ver docs/transcripcion.md)"
}
$hfwant = '0.9.67'
$hfsrc = Get-Content src\edit\hyperframes.ts -ErrorAction SilentlyContinue | Select-String 'HYPERFRAMES_VERSION = "([0-9.]+)"' | Select-Object -First 1
if ($hfsrc) { $hfwant = $hfsrc.Matches[0].Groups[1].Value }
$hfbin = EnvVal 'HYPERFRAMES_BIN'
$hfcmd = $null; $hfpre = @()
if ($hfbin) {
  if ($hfbin -match '\.(mjs|js)$') { $hfcmd = 'node'; $hfpre = @($hfbin) } else { $hfcmd = $hfbin }
} elseif (Has hyperframes) { $hfcmd = 'hyperframes' }
elseif ($env:APPDATA -and (Test-Path "$env:APPDATA\npm\hyperframes.cmd")) { $hfcmd = "$env:APPDATA\npm\hyperframes.cmd" }
if ($hfcmd) {
  $hfv = ''
  try { $hfv = [regex]::Match(((& $hfcmd @hfpre --version 2>$null) -join ' '), '\d+\.\d+\.\d+').Value } catch { }
  if ($hfv -eq $hfwant) {
    Ok "HyperFrames $hfv (dibuja el video)"
    $hfb = ''
    try { $hfb = ((& $hfcmd @hfpre browser path 2>$null) | Select-Object -Last 1) } catch { }
    if ($hfb -and (Test-Path "$hfb")) { Ok 'Navegador de HyperFrames' } else { Bad 'Navegador de HyperFrames: falta (unos 200 MB): hyperframes browser ensure' }
  } else { Bad "HyperFrames ${hfv}: hace falta la ${hfwant}: npm install -g hyperframes@$hfwant" }
} else { Bad "HyperFrames: no esta instalado: npm install -g hyperframes@$hfwant" }
$fontsOk = $true
if (Test-Path brand\estilo-video.json) {
  $names = [regex]::Matches((Get-Content brand\estilo-video.json -Raw), '"archivo"\s*:\s*"([^"]+)"') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
  foreach ($f in $names) {
    if (-not ((Test-Path -LiteralPath "brand\recursos\fuentes\$f") -or (Test-Path -LiteralPath "assets\fonts\$f"))) { Bad "Fuente ${f}: no esta en brand\recursos\fuentes\ ni en assets\fonts\"; $fontsOk = $false }
  }
}
if ($fontsOk) { Ok 'Fuentes del estilo de video' }

Write-Host "`nHerramienta"
if (Test-Path node_modules) { Ok 'Dependencias instaladas' } else { Bad 'Dependencias: falta correr pnpm install' }
if (Test-Path data\motor.db) { Ok 'Base de datos' } else { Bad 'Base de datos: falta correr pnpm db:migrate' }
if (Test-Path config\competitors.json) { Ok 'Cuentas de referencia' } else { Bad 'config\competitors.json: falta (paso 5)' }

Write-Host "`nClaves en .env"
$envText = if (Test-Path .env) { [IO.File]::ReadAllLines((Resolve-Path .env)) } else { @() }
function HasKey($k) { [bool]($envText | Where-Object { $_ -match "^$k=.+" }) }
foreach ($k in 'APIFY_TOKEN','IG_GRAPH_TOKEN','IG_USER_ID','IG_LOGIN','OWN_HANDLE') { if (HasKey $k) { Ok $k } else { Bad "${k}: falta" } }
foreach ($k in 'R2_ACCOUNT_ID','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','R2_BUCKET') { if (HasKey $k) { Ok $k } else { Opt "${k}: falta (solo para publicar desde el panel)" } }
foreach ($k in 'TELEGRAM_BOT_TOKEN','TELEGRAM_CHAT_ID','GITHUB_TOKEN') { if (HasKey $k) { Ok $k } else { Opt "${k}: opcional" } }

Write-Host "`nMarca"
if (Test-Path node_modules) { pnpm -s brand:check } else { Opt 'Se revisa despues de pnpm install' }
