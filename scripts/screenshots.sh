#!/usr/bin/env bash
# Capturas del README sobre una copia de fixtures/demo, vía WebDriver.
# Requiere: Vite en :1420 (npm run dev), binario debug compilado, tauri-driver.
# Al terminar restaura el localStorage (tema, anchos) que comparte con la app de desarrollo.
set -euo pipefail

usage() {
  cat <<'EOF'
Uso: scripts/screenshots.sh [--out DIR] [--gif-only] [--help]
  --out DIR    destino (por defecto docs/screenshots)
  --gif-only   solo el GIF de adjuntos (demo.gif)
Genera: hero, search, folders, themes (montaje) y demo.gif, sin metadatos.
EOF
}

ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
OUT="$ROOT/docs/screenshots"
GIF_ONLY=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT="$(readlink -f "$2")"; shift 2 ;;
    --gif-only) GIF_ONLY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

log() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

command -v magick >/dev/null || die "falta ImageMagick (magick)"
DRIVER="${TAURI_DRIVER:-$HOME/.cargo/bin/tauri-driver}"
[[ -x "$DRIVER" ]] || die "falta tauri-driver ($DRIVER): cargo install tauri-driver --locked"
[[ -x "$ROOT/src-tauri/target/debug/warnotes" ]] || die "falta el binario debug: npm run tauri build -- --debug, o npm run tauri dev una vez"
timeout 3 bash -c '</dev/tcp/127.0.0.1/1420' 2>/dev/null || die "Vite no está en :1420 (npm run dev)"
if timeout 1 bash -c '</dev/tcp/127.0.0.1/4444' 2>/dev/null; then die "el puerto 4444 está ocupado (¿otro tauri-driver?)"; fi

WORK="$(mktemp -d)"
export WD_DIR="$WORK/wd"
W() { timeout 30 node "$ROOT/scripts/wd.mjs" "$@" >/dev/null; }
J() { timeout 30 node "$ROOT/scripts/wd.mjs" js "$1"; }
pause() { sleep "${1:-1}"; }

cp -r "$ROOT/fixtures/demo" "$WORK/Work"
WARNOTES_DATA_DIR="$WORK/Work" "$DRIVER" --port 4444 >"$WORK/driver.log" 2>&1 &
DRIVER_PID=$!
SAVED=""
cleanup() {
  if [[ -n "$SAVED" ]]; then
    J "const s=$SAVED; Object.keys(localStorage).filter(k=>k.startsWith('warnotes:')).forEach(k=>localStorage.removeItem(k)); for (const [k,v] of Object.entries(s)) localStorage.setItem(k,v); return 'restored'" >/dev/null || log "no pude restaurar localStorage"
  fi
  timeout 15 node "$ROOT/scripts/wd.mjs" stop >/dev/null 2>&1 || true
  kill "$DRIVER_PID" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT
pause 2

log "abriendo la app sobre una copia de fixtures/demo"
W start
pause 4
SAVED="$(J "const o={}; for (const k of Object.keys(localStorage)) if (k.startsWith('warnotes:')) o[k]=localStorage.getItem(k); return JSON.stringify(o)")"
W size 1360 860

open_note() {
  J "const r=[...document.querySelectorAll('.note-row')].find(e=>e.textContent.includes('$1')); if(!r) return 'missing'; r.click(); return 'ok'" | grep -q ok || die "no encontré la nota: $1"
  pause 1
}
set_theme() {
  # Valores por defecto (fuentes, tamaños, columnas): las capturas no heredan lo que uses en Dev.
  J "['prefs','noteFont','uiZoom','layout','split'].forEach(k=>localStorage.removeItem('warnotes:'+k)); localStorage.setItem('warnotes:theme', JSON.stringify('$1')); localStorage.setItem('warnotes:sort', JSON.stringify({key:'modified',dir:'desc'})); location.reload(); return 1" >/dev/null
  pause 3
  # Las capturas muestran la app como la ve un usuario: sin los sellos del build de desarrollo.
  J "document.head.insertAdjacentHTML('beforeend','<style>.badge-dev,.sb-dev{display:none!important}</style>'); return 1" >/dev/null
}
shot() { W shot "$1"; }

mkdir -p "$OUT"
static_shots() {
set_theme warnotes
J "const f=[...document.querySelectorAll('.sidebar *')].filter(e=>e.children.length===0 && e.textContent.trim()==='Runbooks'); f.at(-1)?.click(); return 1" >/dev/null
pause 1
J "document.querySelectorAll('.tree-row, .note-folder').forEach(e=>{ if(/Runbooks|Web/.test(e.textContent) && e.getAttribute('aria-expanded')==='false') e.click(); }); return 1" >/dev/null
J "const r=[...document.querySelectorAll('.sidebar *')].filter(e=>e.children.length===0 && e.textContent.trim()==='All Notes'); r.at(-1)?.click(); return 1" >/dev/null
pause 1
open_note "Runbook: nginx 502"
shot hero

log "búsqueda"
W type 'input[type="search"], .search input' 'rolback'   # typo a propósito
pause 2
shot search
W keys Escape

log "carpetas"
open_note "LVM: extend"
W click '.folder-button'
pause 1
shot folders
W keys Escape

log "temas"
for t in war cia kgb dark light sepia aero aero-dark og custom; do
  if [[ "$t" == custom ]]; then
    J "localStorage.setItem('warnotes:customTheme', JSON.stringify({base:'dark', palette:'dracula', overrides:{}})); return 1" >/dev/null
  fi
  set_theme "$t"
  open_note "Runbook: nginx 502"
  shot "theme-$t"
done

log "copiando a $OUT"
SHOTS="$WD_DIR/shots"
for n in hero search folders; do
  magick "$SHOTS/$n.png" -strip "$OUT/$n.png"
done
cp "$SHOTS/hero.png" "$SHOTS/theme-warnotes.png"
# Rótulos en la fuente de la app, con los nombres que muestra el menú de temas.
FONT="$ROOT/node_modules/@fontsource/overpass/files/overpass-latin-600-normal.woff"
[[ -f "$FONT" ]] || die "falta Overpass en node_modules (npm install)"
tiles=()
for t in warnotes war cia kgb dark light sepia aero aero-dark og custom; do
  case "$t" in
    warnotes) label="Default" ;;
    cia|kgb) label="${t^^}" ;;
    aero-dark) label="Aero Dark" ;;
    og) label="Zune" ;;
    custom) label="Custom (Dark + Dracula)" ;;
    *) label="${t^}" ;;
  esac
  magick "$SHOTS/theme-$t.png" -resize 680x -background '#0d1014' -gravity north -splice 0x44 \
    -font "$FONT" -pointsize 22 -fill '#d29922' -annotate +0+10 "$label" "$WORK/tile-$t.png"
  tiles+=( "$WORK/tile-$t.png" )
done
magick montage "${tiles[@]}" -tile 4x3 -geometry +10+10 -background '#0d1014' -strip "$OUT/themes.png"
}

if (( ! GIF_ONLY )); then static_shots; fi

log "GIF: arrastrar, pegar, redimensionar"
set_theme warnotes
timeout 300 node "$ROOT/scripts/demo-gif.mjs" "$OUT/demo.gif"
ls -la "$OUT" >&2
log "listo"
