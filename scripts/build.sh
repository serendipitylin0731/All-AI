#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 scripts/version.py check
ALLAI_GO_BIN="${ALLAI_GO:-$(command -v go || true)}"
if [[ -z "$ALLAI_GO_BIN" ]]; then ALLAI_GO_BIN="$HOME/.local/share/allai-toolchain/go/bin/go"; fi
if [[ ! -x "$ALLAI_GO_BIN" ]]; then echo 'Install Go 1.26+ or set ALLAI_GO=/path/to/go' >&2; exit 1; fi
mkdir -p dist
for ALLAI_TARGET in linux/amd64 linux/arm64 windows/amd64 windows/arm64; do
    ALLAI_OS="${ALLAI_TARGET%/*}"
    ALLAI_ARCH="${ALLAI_TARGET#*/}"
    ALLAI_SUFFIX=''
    if [[ "$ALLAI_OS" == windows ]]; then ALLAI_SUFFIX='.exe'; fi
    GOOS="$ALLAI_OS" GOARCH="$ALLAI_ARCH" CGO_ENABLED=0 "$ALLAI_GO_BIN" build -trimpath -buildvcs=false -ldflags='-s -w' -o "dist/allai-$ALLAI_OS-$ALLAI_ARCH$ALLAI_SUFFIX" ./cmd/allai
done
cp dist/allai-linux-amd64 dist/.allai-build-new
mv -f dist/.allai-build-new dist/allai
python3 scripts/package.py
