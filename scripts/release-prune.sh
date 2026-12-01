#!/usr/bin/env bash
# Deja publicado solo el último release de GitHub: borra los anteriores (página y archivos).
# Los tags quedan (son el código de cada versión y los usa CHANGELOG.md).
#
# Los updates no dependen de los releases viejos: la app baja siempre el latest.json del último.
set -euo pipefail

usage() {
  cat <<'EOF'
Uso: scripts/release-prune.sh [--dry-run] [--yes]

Borra de GitHub todos los releases publicados menos el último ("Latest").
Antes comprueba que:
  - el último tenga los paquetes y el latest.json de su versión;
  - cada archivo que se va a borrar esté idéntico (SHA-256) en
    ~/warnotes-releases/<tag>/ (o WARNOTES_RELEASES). Si falta alguno, ese
    release no se borra.
No toca tags ni borradores.

Opciones:
  --dry-run   muestra qué borraría
  --yes       no pregunta
  -h, --help  esta ayuda

Salidas: 0 = quedó solo el último, 1 = algo no se pudo borrar o comprobar, 2 = uso incorrecto.
EOF
}

REPO="lauch4/warnotes"
LOCAL="${WARNOTES_RELEASES:-$HOME/warnotes-releases}"
DRY=0
YES=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY=1; shift ;;
    --yes) YES=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

log() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }
api() { timeout 60 gh api "$@"; }

for c in gh sha256sum sort python3; do command -v "$c" >/dev/null || die "falta $c"; done

latest="$(api "repos/$REPO/releases/latest" --jq .tag_name)" || die "no pude leer el último release"
[[ "$latest" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "tag inesperado en el último release: $latest"
published="$(api --paginate "repos/$REPO/releases" --jq '.[] | select(.draft | not) | .tag_name')" \
  || die "no pude listar los releases"

# "Latest" es una marca que se puede poner a mano: tiene que ser también la versión más alta.
highest="$(sort -V <<<"$published" | tail -n 1)"
[[ "$latest" == "$highest" ]] || die "Latest es $latest pero hay una versión más alta publicada ($highest): no borro nada"

names="$(api "repos/$REPO/releases/tags/$latest" --jq '.assets[] | select(.state == "uploaded") | .name')" \
  || die "no pude leer los archivos de $latest"
for want in 'latest\.json' 'SHA256SUMS' '.*\.rpm' '.*\.deb' '.*\.AppImage'; do
  grep -qxE "$want" <<<"$names" || die "al release $latest le falta un archivo ($want): no borro nada"
done
version="$(timeout 60 gh release download "$latest" -R "$REPO" -p latest.json -O - \
  | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["version"])')" || die "no pude leer latest.json de $latest"
[[ "v$version" == "$latest" ]] || die "latest.json dice $version y el release es $latest: no borro nada"

# ¿Está cada archivo del release, idéntico, en la carpeta local?
has_local_copy() {
  local tag="$1" digest name assets sum
  assets="$(api "repos/$REPO/releases/tags/$tag" --jq '.assets[] | [.digest // "-", .name] | @tsv')" || return 1
  while IFS=$'\t' read -r digest name; do
    [[ -n "$name" ]] || continue
    if [[ ! -f "$LOCAL/$tag/$name" ]]; then log "$tag: falta $LOCAL/$tag/$name"; return 1; fi
    sum="$(sha256sum "$LOCAL/$tag/$name")" || return 1
    if [[ "sha256:${sum%% *}" != "$digest" ]]; then log "$tag: $name no es igual a la copia local"; return 1; fi
  done <<<"$assets"
}

old=()
failed=0
while read -r tag; do
  [[ -n "$tag" && "$tag" != "$latest" ]] || continue
  if has_local_copy "$tag"; then old+=("$tag"); else log "$tag: no se borra"; failed=1; fi
done <<<"$published"

log "queda: $latest"
if (( ${#old[@]} == 0 )); then
  log "no hay releases viejos para borrar"
  exit "$failed"
fi
log "se borran (copia local idéntica): ${old[*]}"
if (( DRY )); then log "(dry-run) no borré nada"; exit "$failed"; fi
if (( ! YES )); then
  read -r -p "¿Borrar ${#old[@]} releases de GitHub? [s/N] " answer || answer=""
  [[ "$answer" == [sS] ]] || { log "no borré nada"; exit 1; }
fi
for tag in "${old[@]}"; do
  if timeout 60 gh release delete "$tag" -R "$REPO" --yes >/dev/null; then
    log "borrado: $tag"
  else
    log "ERROR: no se pudo borrar $tag"
    failed=1
  fi
done
exit "$failed"
