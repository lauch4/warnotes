#!/usr/bin/env bash
# Paquetes de un release (.deb, .rpm, .AppImage) compilados dentro de Ubuntu 22.04 (podman).
#
# Por qué un contenedor: un binario compilado en Fedora 44 pide la glibc de Fedora 44 y no
# arranca en Ubuntu 22.04/24.04 ni en Debian 12. Compilado sobre la glibc vieja de Ubuntu 22.04,
# anda en esas y en todas las más nuevas. Se compila el commit actual (git archive), no tu copia
# de trabajo: el paquete corresponde exactamente al código del tag.
set -euo pipefail

usage() {
  cat <<'EOF'
Uso: scripts/release-build.sh [opciones]

Compila los paquetes del commit actual y los deja con su SHA256SUMS en
~/warnotes-releases/v<versión>/. Después los instala en contenedores limpios
(Fedora 44, Ubuntu 24.04, Debian 12) para comprobar que instalan y enlazan.

Opciones:
  --out DIR      carpeta de salida (por defecto ~/warnotes-releases/v<versión>)
  --no-verify    solo compilar, sin la prueba de instalación
  --verify-only  solo la prueba de instalación, sobre lo que ya hay en --out
  --dry-run      muestra qué haría, sin compilar nada
  -h, --help     esta ayuda

Primera vez: ~20 min (arma la imagen y compila todo). Después: ~8 min.
Salidas: 0 = ok, 1 = falló un paso, 2 = uso incorrecto.
EOF
}

ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
OUT=""
VERIFY=1
BUILD=1
DRY=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; OUT="$2"; shift 2 ;;
    --no-verify) VERIFY=0; shift ;;
    --verify-only) BUILD=0; shift ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

log() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }
TMP=""
cleanup() { if [[ -n "$TMP" ]]; then rm -rf "$TMP"; fi; }
trap cleanup EXIT

command -v podman >/dev/null || die "falta podman (sudo dnf install podman)"
VERSION="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$ROOT/src-tauri/tauri.conf.json")"
OUT="${OUT:-$HOME/warnotes-releases/v$VERSION}"
SHA="$(git -C "$ROOT" rev-parse --short HEAD)"

# Mismas versiones que en esta máquina: lo que se probó acá es lo que se empaqueta.
NODE_VERSION="22.22.2"
RUST_VERSION="1.99.1"
IMAGE="localhost/warnotes-builder:ubuntu22.04-rust$RUST_VERSION-node$NODE_VERSION"

build_image() {
  if podman image exists "$IMAGE"; then return; fi
  log "armando la imagen de compilación $IMAGE (una sola vez, ~5 min)"
  podman build -t "$IMAGE" --build-arg NODE_VERSION="$NODE_VERSION" --build-arg RUST_VERSION="$RUST_VERSION" -f - "$ROOT/scripts" <<'EOF'
FROM docker.io/library/ubuntu:22.04
ENV DEBIAN_FRONTEND=noninteractive
# Dependencias de Tauri 2 en Linux (https://v2.tauri.app/start/prerequisites/).
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential curl wget file ca-certificates xz-utils pkg-config patchelf \
      libwebkit2gtk-4.1-dev libgtk-3-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev \
 && rm -rf /var/lib/apt/lists/*
ARG NODE_VERSION
RUN cd /tmp && f="node-v${NODE_VERSION}-linux-x64.tar.xz" \
 && curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/$f" \
 && curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt" | grep "  $f\$" | sha256sum -c - \
 && tar -xJf "$f" -C /usr/local --strip-components=1 && rm "$f"
ARG RUST_VERSION
ENV RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo PATH=/usr/local/cargo/bin:$PATH
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain "${RUST_VERSION}"
EOF
}

build() {
  [[ -z "$(git -C "$ROOT" status --porcelain -- . ':!fixtures')" ]] \
    || die "hay cambios sin commitear (fuera de fixtures/): el paquete tiene que salir de un commit"
  if [[ -d "$OUT" ]] && compgen -G "$OUT/*" >/dev/null; then
    die "$OUT ya tiene archivos: borralos o usá --out otra carpeta"
  fi
  log "versión $VERSION, commit $SHA -> $OUT"
  if (( DRY )); then log "(dry-run) armaría $IMAGE y compilaría deb, rpm y AppImage"; return; fi
  build_image
  mkdir -p "$OUT"
  TMP="$(mktemp -d)"
  local src="$TMP/src"
  mkdir "$src"
  git -C "$ROOT" archive HEAD | tar -x -C "$src"
  log "compilando en el contenedor (log: $OUT/build.log)"
  # Volúmenes con nombre: el registro de crates, npm, target/ y las herramientas del AppImage
  # (que Tauri baja de GitHub) sobreviven entre releases: un corte de DNS no tira la compilación.
  # APPIMAGE_EXTRACT_AND_RUN: linuxdeploy es un AppImage y en el contenedor no hay FUSE.
  # shellcheck disable=SC2016  # las variables se expanden dentro del contenedor
  if ! timeout 3600 podman run --rm \
      -v "$src:/src:Z" -v "$OUT:/out:Z" \
      -v warnotes-cargo-registry:/usr/local/cargo/registry \
      -v warnotes-npm-cache:/root/.npm \
      -v warnotes-target:/target \
      -v warnotes-tauri-tools:/root/.cache/tauri \
      -e CARGO_TARGET_DIR=/target -e APPIMAGE_EXTRACT_AND_RUN=1 -e CI=true \
      -w /src "$IMAGE" bash -euo pipefail -c '
        npm ci --no-audit --no-fund
        npm run tauri build
        b=/target/release/bundle
        cp "$b"/deb/*.deb "$b"/rpm/*.rpm "$b"/appimage/*.AppImage /out/' >"$OUT/build.log" 2>&1; then
    tail -n 30 "$OUT/build.log" >&2
    die "falló la compilación (log completo: $OUT/build.log)"
  fi
  mv "$OUT/build.log" "$OUT/../build-v$VERSION.log"
  (cd "$OUT" && sha256sum -- *.deb *.rpm *.AppImage >SHA256SUMS)
  # glibc más nueva que pide el binario: tiene que ser la de Ubuntu 22.04 (2.35) o menos.
  local glibc
  glibc="$(mkdir "$TMP/rpm" && cd "$TMP/rpm" && rpm2cpio "$OUT"/*.rpm | cpio -id --quiet ./usr/bin/warnotes \
    && objdump -T usr/bin/warnotes | grep -o 'GLIBC_[0-9.]*' | sort -uV | tail -1)" || glibc="?"
  log "listo en $OUT (el binario pide glibc hasta $glibc):"
  (cd "$OUT" && sha256sum -c SHA256SUMS) >&2
}

verify() {
  if ! compgen -G "$OUT/*.rpm" >/dev/null || ! compgen -G "$OUT/*.deb" >/dev/null; then die "no hay paquetes en $OUT"; fi
  (cd "$OUT" && sha256sum -c --quiet SHA256SUMS) || die "SHA256SUMS no coincide"
  # Instalar como lo haría un usuario y comprobar que el binario encuentra todas sus librerías.
  # shellcheck disable=SC2016  # se expande dentro del contenedor
  local check='bin=$(command -v warnotes) && ! ldd "$bin" | grep "not found" && echo "OK $bin"'
  local distro cmd
  for distro in fedora:44 ubuntu:24.04 debian:12; do
    case "$distro" in
      fedora:*) cmd="dnf install -y -q /out/*.rpm >/dev/null && $check" ;;
      *) cmd="apt-get update -qq && apt-get install -y -qq /out/*.deb >/dev/null && $check" ;;
    esac
    log "instalando en $distro"
    if (( DRY )); then continue; fi
    timeout 900 podman run --rm -v "$OUT:/out:ro,z" -e DEBIAN_FRONTEND=noninteractive \
      "docker.io/library/$distro" bash -euo pipefail -c "$cmd" >&2 || die "no instala o no enlaza en $distro"
  done
  log "los paquetes instalan y enlazan en Fedora 44, Ubuntu 24.04 y Debian 12"
}

if (( BUILD )); then build; fi
if (( VERIFY )); then verify; fi
