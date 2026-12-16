#!/bin/zsh
# Guarda un secreto en .env sin mostrarlo en pantalla ni en el historial.
# Uso: zsh scripts/set-secret.sh NOMBRE_VARIABLE
set -eu
name="${1:?Falta el nombre de la variable}"
[[ "$name" =~ '^[A-Z][A-Z0-9_]*$' ]] || { echo "Nombre no válido: $name"; exit 1; }
cd "${0:A:h}/.."
read -rs "value?Pega el valor de $name y Enter (no se verá): "
echo
[[ -n "$value" ]] || { echo "No pegaste nada. No cambié nada."; exit 1; }
touch .env
tmp="$(mktemp)"
# Quita la línea vieja (si existe) y agrega la nueva al final.
{ grep -v "^${name}=" .env || true; } > "$tmp"
printf '%s=%s\n' "$name" "$value" >> "$tmp"
mv "$tmp" .env
chmod 600 .env
unset value
echo "OK: $name guardado en .env"
