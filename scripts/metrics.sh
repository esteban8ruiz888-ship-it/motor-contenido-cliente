#!/bin/zsh
# Métricas cada 4 horas (launchd), para capturar tus posts cerca de las 24 h, 72 h, 7 días y 30 días.
# Solo usa la API de Instagram: no gasta crédito de Apify ni llamadas a Claude.

export PATH="/opt/homebrew/bin:/.local/bin:/usr/local/bin:/usr/bin:/bin"
cd "/.." || exit 1

echo "===== $(date '+%Y-%m-%d %H:%M:%S') · métricas ====="
pnpm -s metrics || echo "!!! pnpm metrics terminó con error"
