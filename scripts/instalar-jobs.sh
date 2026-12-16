#!/bin/zsh
# Crea y carga las tres tareas automáticas con las rutas de esta Mac:
#   daily (7:00 a. m.), metrics (cada 4 horas) y panel (siempre encendido).
set -eu
ROOT="${0:A:h:h}"
AGENTS="$HOME/Library/LaunchAgents"
LOGS="$HOME/Library/Logs/motor-contenido"
mkdir -p "$AGENTS" "$LOGS"

write_plist() { # nombre script bloque-de-horario
  local name=$1 script=$2 schedule=$3
  local file="$AGENTS/com.motorcontenido.$name.plist"
  cat > "$file" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.motorcontenido.$name</string>
  <key>ProgramArguments</key>
  <array><string>/bin/zsh</string><string>$ROOT/scripts/$script</string></array>
$schedule
  <key>StandardOutPath</key><string>$LOGS/$name.log</string>
  <key>StandardErrorPath</key><string>$LOGS/$name.log</string>
</dict>
</plist>
PLIST
  launchctl bootout "gui/$(id -u)" "$file" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$file"
  print "✅ com.motorcontenido.$name cargada"
}

write_plist daily daily.sh '  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>7</integer><key>Minute</key><integer>0</integer></dict>'
write_plist metrics metrics.sh '  <key>StartInterval</key><integer>14400</integer>'
write_plist panel panel.sh '  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>'
print "Logs en $LOGS"
