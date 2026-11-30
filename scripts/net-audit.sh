#!/usr/bin/env bash
# Auditoría de red: usa WarNotes con una nota llena de contenido web mientras strace registra
# CADA conexión de la app y de todos sus procesos (WebKit incluido). Sostiene lo que dice el
# README en "Your notes stay yours". Corre aislada: pantalla virtual, HOME temporal y fixtures.
set -euo pipefail

usage() {
  cat <<'USAGE'
Uso: scripts/net-audit.sh [--updates-off] [BINARIO]
  BINARIO         por defecto /usr/bin/warnotes
  --updates-off   con el chequeo de updates apagado en Preferences (tiene que dar cero)
Requiere: strace, Xvfb, dbus-run-session, node, tauri-driver y WebKitWebDriver.
Salida: destinos fuera de la máquina (cualquier puerto, TCP y UDP) y consultas DNS.
Exit: 0 = ninguno fuera de lo esperado · 1 = hay conexiones inesperadas · 2 = no se pudo probar
USAGE
}

MODE=on BIN=/usr/bin/warnotes
while [[ $# -gt 0 ]]; do
  case "$1" in
    --updates-off) MODE=off ;;
    -h|--help) usage; exit 0 ;;
    -*) usage >&2; exit 2 ;;
    *) BIN="$(readlink -f "$1")" ;;
  esac
  shift
done
log() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
die() { log "ERROR: $*"; exit 2; }
ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
DRIVER="${TAURI_DRIVER:-$HOME/.cargo/bin/tauri-driver}"
NODE="$(command -v node)" || die "falta node"
for c in strace Xvfb dbus-run-session; do command -v "$c" >/dev/null || die "falta $c"; done
[[ -x "$DRIVER" && -x "$BIN" ]] || die "falta tauri-driver o $BIN"
if ss -ltn | grep -qE ':444[45] '; then die "los puertos 4444/4445 están ocupados"; fi

H="$(mktemp -d)"
DRV="" XV=""
cleanup() {
  WD_DIR="$H/wd" timeout 10 "$NODE" "$ROOT/scripts/wd.mjs" stop >/dev/null 2>&1 || true
  [[ -n "$DRV" ]] && kill -- "-$DRV" 2>/dev/null
  [[ -n "$XV" ]] && kill "$XV" 2>/dev/null
  sleep 1
  rm -rf -- "${H:?}"
}
trap cleanup EXIT
Xvfb :96 -screen 0 1400x900x24 -nolisten tcp >/dev/null 2>&1 & XV=$!
sleep 1
git -C "$ROOT" archive HEAD fixtures/work | tar -x -C "$H"
mv "$H/fixtures/work" "$H/Work"
cat >"$H/Work/notes/Remote content.md" <<'NOTE'
---
title: Remote content
created: '2024-06-06T06:06:00.000Z'
modified: '2024-06-06T06:30:00.000Z'
tags: [Pruebas]
---

# Remote content

![md](https://example.com/md.png) <img src="https://example.com/html.png" srcset="https://example.com/2x.png 2x">

<span style="background-image:url(https://example.net/bg.png)">css</span>

<video src="https://www.example.net/v.mp4" poster="https://www.example.net/p.png"></video>

<picture><source srcset="https://example.org/a.webp"><img src="//example.org/b.png"></picture>

<svg><image href="https://example.com/svg.png"/><use href="https://example.com/x.svg#a"/></svg>

<link rel="dns-prefetch" href="https://example.edu"><link rel="stylesheet" href="https://example.edu/s.css">
<iframe src="https://example.edu/f"></iframe><object data="https://example.edu/o"></object><embed src="https://example.edu/e">
<meta http-equiv="refresh" content="1;url=https://example.edu/m"><script src="https://example.edu/s.js"></script>
<a href="https://example.edu/l" ping="https://example.edu/ping">link</a>
NOTE
cat >"$H/app.sh" <<APP
#!/usr/bin/env bash
exec strace -f -qq -yy -s 256 -e trace=%network -e signal=none -o "$H/strace.log" "$BIN" "\$@"
APP
chmod +x "$H/app.sh"
export HOME="$H" XDG_CONFIG_HOME="$H/.config" XDG_DATA_HOME="$H/.local/share" XDG_CACHE_HOME="$H/.cache" XDG_STATE_HOME="$H/.local/state"
export DISPLAY=:96 GDK_BACKEND=x11 WARNOTES_DATA_DIR="$H/Work" WD_DIR="$H/wd" WD_APP="$H/app.sh"
unset WAYLAND_DISPLAY
W() { timeout 60 "$NODE" "$ROOT/scripts/wd.mjs" "$@"; }
open_app() {
  setsid dbus-run-session -- "$DRIVER" --port 4444 >"$H/driver.log" 2>&1 & DRV=$!
  sleep 2
  W start >/dev/null || die "WebDriver no pudo abrir la app: $(tail -3 "$H/driver.log")"
}

if [[ $MODE == off ]]; then
  # Primera apertura solo para apagar el chequeo; se mide la segunda, desde que arranca.
  open_app
  W js "localStorage.setItem('warnotes:prefs', JSON.stringify({dropAction: 'ask', checkUpdates: false})); return 1" >/dev/null
  sleep 2
  W js "setTimeout(() => window.__TAURI_INTERNALS__.invoke('plugin:window|close', {label: 'main'}), 100); return 1" >/dev/null || true
  sleep 2
  W stop >/dev/null 2>&1 || true
  kill -- "-$DRV" 2>/dev/null || true
  sleep 2
  rm -f "$H/strace.log"
fi
open_app
sleep 8
[[ $MODE == off ]] && log "checkUpdates: $(W js "return String(JSON.parse(localStorage.getItem('warnotes:prefs') || '{}').checkUpdates)")"
W type '.search-box input' 'Remote content' >/dev/null
sleep 5
W click '.result-row' >/dev/null
for _ in $(seq 1 20); do
  [[ "$(W js "return document.querySelectorAll('.preview .remote-media').length")" != 0 ]] && break
  sleep 1
done
seen="$(W js "return document.querySelectorAll('.preview .remote-media').length + ' reemplazos, título: ' + (document.querySelector('.preview h1')?.textContent ?? '(nota sin abrir)')")"
[[ "$seen" == *"Remote content"* ]] || die "la nota no se abrió: $seen"
log "nota abierta: $seen"
W js "fetch('https://example.org/fetch').catch(() => {}); new Image().src = 'https://example.org/img'; navigator.sendBeacon && navigator.sendBeacon('https://example.org/beacon', 'x'); try { new WebSocket('wss://example.org/ws') } catch {} return 1" >/dev/null
for f in pdf html docx md; do
  W js "window.__x = 'pendiente'; window.__TAURI_INTERNALS__.invoke('export_note', {id: 'Remote content.md', format: '$f', path: '$H/out.$f', html: '<p><img src=\"https://www.example.com/x.png\"><video src=\"https://www.example.com/x.mp4\"></video></p>'}).then(() => window.__x = 'ok', e => window.__x = 'error ' + e); return 1" >/dev/null
  sleep 4
  log "export $f: $(W js "return window.__x")"
done
sleep 4
W stop >/dev/null 2>&1 || true
sleep 1

[[ -s "$H/strace.log" ]] || die "strace no registró nada"
log "llamadas de red registradas: $(wc -l <"$H/strace.log")"
# Todo AF_INET/AF_INET6 que no sea loopback, en cualquier puerto. Puerto 0 = getaddrinfo ordenando
# direcciones (connect de un socket UDP: no manda nada), pero igual delata una resolución de nombre.
# Sin -P (PCRE): se arma una línea "ip:puerto" por llamada.
grep -E 'AF_INET' "$H/strace.log" \
  | grep -E '^[0-9]+ +(connect|sendto|sendmsg|sendmmsg)\(' \
  | sed -nE 's/.*htons\(([0-9]+)\).*inet_addr\("([^"]+)"\).*/\2:\1/p; s/.*htons\(([0-9]+)\).*inet_pton\(AF_INET6, "([^"]+)".*/[\2]:\1/p' \
  | grep -vE '^127\.|^\[::1\]|^\[::ffff:127\.|^0\.0\.0\.0' | sort | uniq -c >"$H/out.txt" || true
grep -oE 'sun_path="[^"]*(resolve|nscd|avahi)[^"]*"' "$H/strace.log" | sort | uniq -c >"$H/dns.txt" || true
grep -oE 'htons\(53\).*inet_addr\("[^"]+"' "$H/strace.log" | sed -E 's/.*"([^"]+)"/DNS por \1/' | sort | uniq -c >>"$H/dns.txt" || true
# Nombres pedidos a systemd-resolved (varlink), si se ven.
grep -oE 'ResolveHostname.{0,80}' "$H/strace.log" | grep -oE 'name\\?":\\?"[A-Za-z0-9.-]+' | sed -E 's/.*"//' | sort | uniq -c >"$H/names.txt" || true

echo "== destinos fuera de la máquina (cualquier puerto, TCP/UDP)"; sed 's/^/  /' "$H/out.txt" | grep . || echo "  (ninguno)"
echo "== consultas DNS (conexiones al resolvedor)"; sed 's/^/  /' "$H/dns.txt" | grep . || echo "  (ninguna)"
echo "== nombres consultados"; sed 's/^/  /' "$H/names.txt" | grep . || echo "  (ninguno visible)"
GH="$(getent ahosts github.com | awk '{print $1}' | sort -u || true)"
bad=0
while read -r _ dest; do
  [[ -n "${dest:-}" ]] || continue
  ip="${dest%:*}"; ip="${ip#[}"; ip="${ip%]}"
  if [[ $MODE == on ]] && grep -qxF "$ip" <<<"$GH"; then continue; fi
  echo "  INESPERADO: $dest"; bad=1
done <"$H/out.txt"
if [[ $MODE == off && -s "$H/dns.txt" ]]; then echo "  INESPERADO: hubo consultas DNS"; bad=1; fi
(( bad == 0 )) && echo "OK: $([[ $MODE == on ]] && echo 'solo github.com (chequeo de updates)' || echo 'ninguna conexión')"
exit "$bad"
