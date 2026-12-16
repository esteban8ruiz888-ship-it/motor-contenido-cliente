#!/bin/zsh
# Panel siempre encendido (launchd). Solo escucha en 127.0.0.1 y en la red privada de Tailscale, nunca en internet.
# Espera hasta 2 minutos a que Tailscale tenga IP (por ejemplo al encender la Mac); si no aparece, arranca solo en local.

export PATH="/opt/homebrew/bin:/.local/bin:/usr/local/bin:/usr/bin:/bin"
cd "/.." || exit 1

TS="/Applications/Tailscale.app/Contents/MacOS/Tailscale"
command -v tailscale >/dev/null 2>&1 && TS="tailscale"

for i in {1..24}; do
  if "$TS" ip -4 >/dev/null 2>&1; then break; fi
  sleep 5
done

echo "===== $(date '+%Y-%m-%d %H:%M:%S') · panel ====="
exec node --env-file-if-exists=.env src/cli/panel.ts --tailnet
