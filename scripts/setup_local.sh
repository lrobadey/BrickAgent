#!/usr/bin/env bash
# Installs local, reproducible renderer dependencies. Optional Python/physics environment.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dev="${BRICKAGENT_DEV_DIR:-$root/.brickagent-dev}"
snapshot=b61b905f1173f120f528be9521bb870619c36785
full=0
if [[ "${1:-}" == "--full" ]]; then full=1; shift; fi
if (($#)); then echo "Usage: $0 [--full]" >&2; exit 2; fi
mkdir -p "$dev"
npm ci --no-audit --no-fund --prefix "$root/src/brickagent/viewer"
ldraw="${BRICKAGENT_LDRAW:-$dev/ldraw}"
if [[ ! -d "$ldraw/parts" || ! -d "$ldraw/p" ]]; then
  tmp="$(mktemp -d "$dev/ldraw-download.XXXXXX")"
  trap 'rm -rf -- "$tmp"' EXIT
  curl --fail --location --retry 2 "https://codeload.github.com/kulits/ldraw-parts/tar.gz/$snapshot" -o "$tmp/snapshot.tgz"
  mkdir -p "$tmp/contents"
  tar -xz -f "$tmp/snapshot.tgz" -C "$tmp/contents" --strip-components=2 --wildcards '*/ldraw/parts' '*/ldraw/p' '*/ldraw/LDConfig.ldr'
  [[ ! -e "$ldraw" ]] || { echo "Refusing to replace incomplete $ldraw" >&2; exit 1; }
  mkdir -p "$(dirname "$ldraw")"
  mv "$tmp/contents" "$ldraw"
fi
if ((full)); then
  # Python 3.11 supports the available PyBullet wheel. Use a compatible installed
  # Python, or set PYTHON=python3.11; external dependency versions are pinned as below.
  "${PYTHON:-python3.11}" -m venv "$dev/venv"
  "$dev/venv/bin/python" -m pip install -e "$root" "bricknet==0.1.1" "pybullet==3.2.7" "numpy==2.4.6" "scipy==1.17.1"
  BRICKNET_DATA="${BRICKNET_DATA:-$dev/bricknet}" "$dev/venv/bin/python" -m bricknet fetch-meshes
fi
printf 'export BRICKAGENT_LDRAW=%q\n' "$ldraw"
printf 'export BRICKNET_DATA=%q\n' "${BRICKNET_DATA:-$dev/bricknet}"
printf '%s\n' 'export EGL_PLATFORM=surfaceless LIBGL_ALWAYS_SOFTWARE=1'
if [[ -f /usr/share/glvnd/egl_vendor.d/50_mesa.json ]]; then
  printf '%s\n' 'export __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/50_mesa.json'
fi
if ((full)); then printf 'source %q\n' "$dev/venv/bin/activate"; fi
echo "For an image-only smoke test (Linux/Mesa): BRICKAGENT_LDRAW=\"$ldraw\" python3 scripts/smoke_renderer.py"
