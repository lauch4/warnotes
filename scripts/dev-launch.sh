#!/usr/bin/env bash
# Abre WarNotes Dev (Vite + Tauri, build de desarrollo) desde el menú de GNOME.
# Es otra app que la instalada: otro ícono, otra config, otro localStorage.
# Si ya está abierta, no hace nada. Log: ~/.local/state/warnotes/dev.log
set -euo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
cd "$ROOT"
LOG="${XDG_STATE_HOME:-$HOME/.local/state}/warnotes/dev.log"
mkdir -p "$(dirname "$LOG")"

# Solo cuenta el binario de desarrollo (la versión instalada también se llama "warnotes").
for pid in $(pgrep -x warnotes || true); do
  if [[ "$(readlink "/proc/$pid/exe" 2>/dev/null)" == "$ROOT/src-tauri/target/debug/warnotes" ]]; then
    echo "$(date -Is) ya está abierta (pid $pid), nada que hacer" >>"$LOG"
    exit 0
  fi
done

echo "$(date -Is) iniciando desde $ROOT" >>"$LOG"
exec npm run app:dev >>"$LOG" 2>&1
