#!/usr/bin/env bash
# Abre WarNotes en modo desarrollo (Vite + Tauri) desde el menú de GNOME.
# Si ya está abierta, no hace nada. Log: ~/.local/state/warnotes/dev.log
set -euo pipefail

cd "$(dirname "$(readlink -f "$0")")/.."
LOG="${XDG_STATE_HOME:-$HOME/.local/state}/warnotes/dev.log"
mkdir -p "$(dirname "$LOG")"

if pgrep -x warnotes >/dev/null; then
  echo "$(date -Is) ya está abierta, nada que hacer" >>"$LOG"
  exit 0
fi

echo "$(date -Is) iniciando desde $(pwd)" >>"$LOG"
exec npm run tauri dev >>"$LOG" 2>&1
