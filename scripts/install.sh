#!/usr/bin/env bash
# Instala WarNotes (build release) para el usuario, sin root, con versiones y rollback.
#
#   ~/.local/opt/warnotes/releases/<id>/warnotes   cada versión instalada
#   ~/.local/opt/warnotes/current -> releases/<id> la que se usa (cambio atómico)
#   ~/.local/bin/warnotes -> current/warnotes      lo que abre el menú de GNOME
#
# Tus notas y tu config (~/.config/app.warnotes/) no se tocan: cambiar de versión es
# cambiar el binario. La versión de desarrollo es otra app (app.warnotes.dev, "WarNotes Dev").
set -euo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
PREFIX="${WARNOTES_PREFIX:-$HOME/.local}"
BASE="$PREFIX/opt/warnotes"
RELEASES="$BASE/releases"
CURRENT="$BASE/current"
BIN="$PREFIX/bin/warnotes"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICONS="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor"
KEEP=3
DRY=0
BUILD=1

usage() {
  cat <<'EOF'
Uso: scripts/install.sh [opciones] [acción]

Acciones:
  (ninguna)     compila la versión release e instala como versión nueva
  --rollback    vuelve a la versión instalada anterior
  --list        lista las versiones instaladas (* = la actual)
  --dev-entry   (re)crea el lanzador "WarNotes Dev" del menú de GNOME
  --uninstall   saca todo lo que instala este script (versiones, symlinks, lanzadores,
                íconos). NO toca tus notas ni la config/tema de la app.

Opciones:
  --no-build    instala el binario ya compilado (src-tauri/target/release/warnotes)
  --keep N      versiones a conservar (por defecto 3; las más viejas se borran)
  --dry-run     muestra lo que haría, sin cambiar nada
  -h, --help    esta ayuda

Exit: 0 ok · 1 error · 2 uso incorrecto
EOF
}

log() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }
run() { if (( DRY )); then log "[dry-run] $*"; else "$@"; fi; }

ACTION=install
while [[ $# -gt 0 ]]; do
  case "$1" in
    --rollback) ACTION=rollback ;;
    --list) ACTION=list ;;
    --dev-entry) ACTION=dev-entry ;;
    --uninstall) ACTION=uninstall ;;
    --no-build) BUILD=0 ;;
    --keep) [[ "${2:-}" =~ ^[1-9][0-9]*$ ]] || { usage >&2; exit 2; }; KEEP="$2"; shift ;;
    --dry-run) DRY=1 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
  shift
done

current_id() { [[ -L "$CURRENT" ]] && basename "$(readlink "$CURRENT")" || true; }
# Versiones por fecha de instalación (el id empieza con la fecha), la más nueva al final.
releases() { [[ -d "$RELEASES" ]] && find "$RELEASES" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort || true; }

switch_to() {
  local id="$1"
  [[ -x "$RELEASES/$id/warnotes" ]] || die "no existe la versión $id"
  run ln -sfn "releases/$id" "$CURRENT.tmp"
  run mv -T "$CURRENT.tmp" "$CURRENT"
  run mkdir -p "$(dirname "$BIN")"
  run ln -sfn "$CURRENT/warnotes" "$BIN"
  log "versión activa: $id"
}

running_note() {
  local pid exe
  for pid in $(pgrep -x warnotes || true); do
    exe="$(readlink "/proc/$pid/exe" 2>/dev/null || true)"
    if [[ "$exe" == "$RELEASES"/* ]]; then
      log "WarNotes está abierta (pid $pid): sigue con la versión vieja hasta que la cierres y la vuelvas a abrir."
      return
    fi
  done
}

desktop_entry() {
  # $1 archivo, $2 nombre, $3 Exec, $4 ícono / WM class
  run mkdir -p "$APPS"
  if (( DRY )); then log "[dry-run] escribir $1"; return; fi
  cat >"$1" <<EOF
[Desktop Entry]
Type=Application
Name=$2
Comment=Notes for critical procedures
Exec=$3
Icon=$4
Terminal=false
Categories=Office;
StartupWMClass=$4
EOF
  command -v desktop-file-validate >/dev/null && desktop-file-validate "$1"
}

install_icons() {
  # $1 nombre del ícono, $2 imagen fuente (1024 px)
  local s
  for s in 32 64 128 256 512; do
    run mkdir -p "$ICONS/${s}x${s}/apps"
    run magick "$2" -resize "${s}x${s}" -strip "$ICONS/${s}x${s}/apps/$1.png"
  done
  command -v gtk-update-icon-cache >/dev/null && run gtk-update-icon-cache -f -t "$ICONS" >/dev/null 2>&1 || true
}

case "$ACTION" in
  uninstall)
    targets=("$BASE" "$BIN" "$APPS/warnotes.desktop" "$APPS/warnotes-dev.desktop")
    for s in 32 64 128 256 512; do
      targets+=("$ICONS/${s}x${s}/apps/warnotes.png" "$ICONS/${s}x${s}/apps/warnotes-dev.png")
    done
    for t in "${targets[@]}"; do
      if [[ -e "$t" || -L "$t" ]]; then
        (( DRY )) || log "borrando ${t/#$HOME/\~}"
        run rm -rf -- "$t"
      fi
    done
    command -v gtk-update-icon-cache >/dev/null && run gtk-update-icon-cache -f -t "$ICONS" >/dev/null 2>&1 || true
    command -v update-desktop-database >/dev/null && run update-desktop-database "$APPS" 2>/dev/null || true
    log "quedan (a propósito): tus notas, ~/.config/app.warnotes* y ~/.local/share/app.warnotes* (config y tema)"
    exit 0
    ;;
  list)
    cur="$(current_id)"
    while read -r id; do
      [[ -n "$id" ]] || continue
      info="$(cat "$RELEASES/$id/BUILD_INFO" 2>/dev/null | tr '\n' ' ')"
      printf '%s %s  %s\n' "$([[ "$id" == "$cur" ]] && echo '*' || echo ' ')" "$id" "$info"
    done < <(releases)
    exit 0
    ;;
  rollback)
    cur="$(current_id)"
    [[ -n "$cur" ]] || die "no hay ninguna versión instalada"
    prev="$(releases | grep -B1 -Fx "$cur" | head -n1)"
    [[ -n "$prev" && "$prev" != "$cur" ]] || die "no hay una versión anterior a $cur"
    switch_to "$prev"
    running_note
    exit 0
    ;;
  dev-entry)
    command -v magick >/dev/null || die "falta ImageMagick (magick)"
    icon_src="$(mktemp --suffix=.png)"
    trap 'rm -f "$icon_src"' EXIT
    # Mismo ícono con una franja "DEV", para no confundirla con la instalada en el dock.
    run magick "$ROOT/src-tauri/icons/app-icon.png" \
      \( -size 1024x200 xc:'#c8473a' -fill white -font "$(fc-match -f '%{file}' 'monospace:bold')" \
         -pointsize 150 -gravity center -annotate +0+0 DEV \) -gravity south -geometry +0+40 -composite "$icon_src"
    install_icons warnotes-dev "$icon_src"
    desktop_entry "$APPS/warnotes-dev.desktop" "WarNotes Dev" "$ROOT/scripts/dev-launch.sh" warnotes-dev
    log "lanzador 'WarNotes Dev' listo"
    exit 0
    ;;
esac

# ---- instalar una versión nueva ----
command -v magick >/dev/null || die "falta ImageMagick (magick)"
if (( BUILD )); then
  log "compilando la versión release (tarda unos minutos)…"
  (cd "$ROOT" && run timeout 1800 npm run tauri build -- --no-bundle)
fi
SRC="$ROOT/src-tauri/target/release/warnotes"
[[ -x "$SRC" ]] || die "no está el binario release: $SRC (compilá sin --no-build)"
if ldd "$SRC" | grep -q 'not found'; then die "al binario le faltan bibliotecas: ldd $SRC"; fi

version="$(grep -m1 '"version"' "$ROOT/src-tauri/tauri.conf.json" | sed -E 's/.*"([0-9][^"]*)".*/\1/')"
sha="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo nogit)"
# "dirty" = cambió algo que entra en el binario (fixtures y docs no cuentan).
[[ -z "$(git -C "$ROOT" status --porcelain -- . ':!fixtures' ':!docs' ':!*.md' 2>/dev/null)" ]] || sha="$sha-dirty"
id="$(date +%Y%m%d-%H%M%S)-v$version-$sha"

log "instalando $id"
run mkdir -p "$RELEASES/$id"
run install -m 0755 "$SRC" "$RELEASES/$id/warnotes"
if (( ! DRY )); then
  printf 'version=%s\ncommit=%s\ninstalled=%s\n' "$version" "$sha" "$(date -Is)" >"$RELEASES/$id/BUILD_INFO"
fi
switch_to "$id"
install_icons warnotes "$ROOT/src-tauri/icons/app-icon.png"
desktop_entry "$APPS/warnotes.desktop" "WarNotes" "$BIN" warnotes
command -v update-desktop-database >/dev/null && run update-desktop-database "$APPS" 2>/dev/null || true

# Conservar las últimas $KEEP versiones (nunca la activa). Son binarios de este script, no datos.
mapfile -t old < <(releases | head -n -"$KEEP")
for o in "${old[@]}"; do
  [[ -n "$o" && "$o" != "$id" ]] || continue
  log "borrando versión vieja $o"
  run rm -rf -- "${RELEASES:?}/$o"
done

running_note
log "listo: abrí WarNotes desde el menú de GNOME. Volver atrás: scripts/install.sh --rollback"
