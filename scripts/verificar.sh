#!/bin/zsh
# Revisa qué tiene instalado esta Mac y qué claves faltan en .env (nunca muestra los valores).
cd "${0:A:h}/.." || exit 1
export PATH="/opt/homebrew/bin:$HOME/.local/bin:/usr/local/bin:$PATH"
ok()   { print "  ✅ $1"; }
bad()  { print "  ❌ $1"; }
opt()  { print "  ⚪ $1"; }

print "Programas"
if command -v node >/dev/null; then
  v=$(node -p 'process.versions.node.split(".")[0]')
  m=$(node -p 'process.versions.node.split(".")[1]')
  (( v > 22 || (v == 22 && m >= 18) )) && ok "Node $(node -v)" || bad "Node $(node -v): hace falta la 22.18 o más nueva"
else bad "Node: no está instalado"; fi
command -v pnpm   >/dev/null && ok "pnpm"   || bad "pnpm: no está instalado"
command -v claude >/dev/null && ok "Claude Code" || bad "Claude Code (comando claude): no está instalado"
command -v ffmpeg >/dev/null && ok "ffmpeg" || bad "ffmpeg: no está instalado (videos): brew install ffmpeg"
command -v ffprobe >/dev/null && ok "ffprobe (viene con ffmpeg)" || bad "ffprobe: no está instalado (viene con ffmpeg): brew install ffmpeg"
[[ -d "/Applications/Google Chrome.app" || -n "${CHROME_PATH:-}" ]] && ok "Google Chrome" || opt "Google Chrome: opcional, para carruseles premium"
command -v tailscale >/dev/null || [[ -d /Applications/Tailscale.app ]] && ok "Tailscale" || opt "Tailscale: opcional, panel en el celular"

# Valor de una variable: primero lo que diga .env, si no el entorno.
envval() {
  local v=""
  [[ -f .env ]] && v=$(grep -E "^$1=" .env | tail -1 | cut -d= -f2- | tr -d '"' | tr -d "'")
  print -r -- "${v:-${(P)1:-}}"
}

print "\nEditor de video (obligatorio para pnpm run edit)"
wbin=$(envval WHISPER_BIN); wbin=${wbin:-whisper-cli}
if command -v "$wbin" >/dev/null || [[ -x "$wbin" ]]; then ok "whisper-cli (transcribe tu voz): $wbin"
else bad "whisper-cli: no está instalado: brew install whisper-cpp"; fi
wmodel=$(envval WHISPER_MODEL); wmodel=${wmodel:-data/models/ggml-base.bin}
if [[ -f "$wmodel" ]]; then
  ok "Modelo de voz: $wmodel"
  [[ "$wmodel" == *ggml-small* || "$wmodel" == *medium* || "$wmodel" == *large* ]] || opt "El modelo es pequeño: los subtítulos salen menos exactos. Recomendado: ggml-small.bin (ver docs/transcripcion.md)"
else
  bad "Modelo de voz: no existe $wmodel (baja ggml-small.bin a data/models/ y pon WHISPER_MODEL=data/models/ggml-small.bin en .env; ver docs/transcripcion.md)"
  [[ -f "$HOME/.cache/whisper-cpp/ggml-small.bin" ]] && opt "Encontré ~/.cache/whisper-cpp/ggml-small.bin: pon WHISPER_MODEL=$HOME/.cache/whisper-cpp/ggml-small.bin en .env"
fi
hfbin=$(envval HYPERFRAMES_BIN); hfbin=${hfbin:-hyperframes}
hfwant=$(grep -o 'HYPERFRAMES_VERSION = "[0-9.]*"' src/edit/hyperframes.ts 2>/dev/null | grep -o '[0-9][0-9.]*')
hfwant=${hfwant:-0.9.67}
if command -v "$hfbin" >/dev/null || [[ -x "$hfbin" ]]; then
  hfv=$("$hfbin" --version 2>/dev/null | grep -o '[0-9]*\.[0-9]*\.[0-9]*' | head -1)
  if [[ "$hfv" == "$hfwant" ]]; then
    ok "HyperFrames $hfv (dibuja el video)"
    hfb=$("$hfbin" browser path 2>/dev/null | tail -1)
    [[ -n "$hfb" && -e "$hfb" ]] && ok "Navegador de HyperFrames" || bad "Navegador de HyperFrames: falta (unos 200 MB): hyperframes browser ensure"
  else bad "HyperFrames ${hfv:-sin versión}: hace falta la $hfwant: npm install -g hyperframes@$hfwant"; fi
else bad "HyperFrames: no está instalado: npm install -g hyperframes@$hfwant"; fi
fonts_ok=1
for f in $(grep -ho '"archivo": *"[^"]*"' brand/estilo-video.json 2>/dev/null | sed 's/.*: *"//; s/"$//' | sort -u); do
  [[ -f "brand/recursos/fuentes/$f" || -f "assets/fonts/$f" ]] || { bad "Fuente $f: no está en brand/recursos/fuentes/ ni en assets/fonts/"; fonts_ok=0; }
done
(( fonts_ok )) && ok "Fuentes del estilo de video"


print "\nHerramienta"
[[ -d node_modules ]] && ok "Dependencias instaladas" || bad "Dependencias: falta correr pnpm install"
[[ -f data/motor.db ]] && ok "Base de datos" || bad "Base de datos: falta correr pnpm db:migrate"
[[ -f config/competitors.json ]] && ok "Cuentas de referencia" || bad "config/competitors.json: falta (paso 5)"

print "\nClaves en .env"
has() { [[ -f .env ]] && grep -Eq "^$1=.+" .env; }
for k in APIFY_TOKEN IG_GRAPH_TOKEN IG_USER_ID IG_LOGIN OWN_HANDLE; do
  has $k && ok "$k" || bad "$k: falta"
done
for k in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET; do
  has $k && ok "$k" || opt "$k: falta (solo para publicar desde el panel)"
done
for k in TELEGRAM_BOT_TOKEN TELEGRAM_CHAT_ID GITHUB_TOKEN; do
  has $k && ok "$k" || opt "$k: opcional"
done

print "\nMarca"
if [[ -d node_modules ]]; then pnpm -s brand:check | sed 's/^/  /'; else opt "Se revisa después de pnpm install"; fi
