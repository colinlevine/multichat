#!/usr/bin/env bash
set -euo pipefail

CHECK_MODE=0
if [ "${1:-}" = "--check" ]; then
  CHECK_MODE=1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 22 ]; then
  NVM_ROOT="${NVM_DIR:-$HOME/.nvm}"
  if [ -d "$NVM_ROOT/versions/node" ]; then
    BEST_NODE_DIR="$(find "$NVM_ROOT/versions/node" -maxdepth 1 -mindepth 1 -type d \( -name 'v2[2-9].*' -o -name 'v[3-9][0-9].*' \) 2>/dev/null | sort -V | tail -n 1 || true)"
    if [ -n "$BEST_NODE_DIR" ] && [ -x "$BEST_NODE_DIR/bin/node" ]; then
      export PATH="$BEST_NODE_DIR/bin:$PATH"
    fi
  fi
fi

rm -rf out
START_NS="$(date +%s%N)"
npm run build >/dev/null
END_NS="$(date +%s%N)"
BUILD_MS="$(( (END_NS - START_NS) / 1000000 ))"
BUILD_S="$(( (BUILD_MS + 999) / 1000 ))"

OUT_KB="$(du -sk out | awk '{print $1}')"
PROD_DEPS="$(node -p 'Object.keys(require("./package.json").dependencies || {}).length')"
GLUE_LOC="$(( $(wc -l < src/preload/index.ts) + $(wc -l < src/main/index.ts) ))"
CORE_LOC="$(find src/main src/shared -name '*.ts' ! -path 'src/main/index.ts' -exec cat {} + | wc -l)"
GLUE_PCT="$(( GLUE_LOC * 100 / (CORE_LOC > 0 ? CORE_LOC : 1) ))"

echo "profile=default"
echo "build_ms=${BUILD_MS}"
echo "build_s=${BUILD_S}"
echo "out_kb=${OUT_KB}"
echo "prod_deps=${PROD_DEPS}"
echo "glue_loc=${GLUE_LOC}"
echo "core_loc=${CORE_LOC}"
echo "glue_pct=${GLUE_PCT}%"

if [ "$CHECK_MODE" -eq 1 ]; then
  FAIL=0
  if [ "$PROD_DEPS" -gt 8 ]; then
    echo "TRIPWIRE FAILED: prod_deps=${PROD_DEPS} > 8" >&2
    FAIL=1
  fi
  if [ "$OUT_KB" -gt 2048 ]; then
    echo "TRIPWIRE FAILED: out_kb=${OUT_KB} > 2048" >&2
    FAIL=1
  fi
  if [ "$BUILD_S" -gt 15 ]; then
    echo "TRIPWIRE FAILED: build_s=${BUILD_S} > 15" >&2
    FAIL=1
  fi
  exit "$FAIL"
fi
