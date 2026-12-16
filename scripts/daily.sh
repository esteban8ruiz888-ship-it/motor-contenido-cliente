#!/bin/zsh
# Corrida diaria programada (launchd la ejecuta cada mañana).
# launchd arranca con un entorno casi vacío: aquí se fija el PATH a node, pnpm y claude.
# Cada paso corre aunque el anterior falle, para que un error de un servicio no frene todo.

export PATH="/opt/homebrew/bin:/.local/bin:/usr/local/bin:/usr/bin:/bin"
cd "/.." || exit 1

echo "===== $(date '+%Y-%m-%d %H:%M:%S') · corrida diaria ====="

echo "--- 1/3 radar, clasificación, plan, guiones, leads y aviso"
pnpm -s daily --per-day 3 --posts 12 || echo "!!! pnpm daily terminó con error"

echo "--- 2/3 métricas de tus posts"
pnpm -s metrics || echo "!!! pnpm metrics terminó con error"

echo "--- 3/3 aprendizaje (sin modelo: solo recalcula pesos)"
pnpm -s learn || echo "!!! pnpm learn terminó con error"

echo "===== fin $(date '+%H:%M:%S') ====="
