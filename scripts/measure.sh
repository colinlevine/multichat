#!/usr/bin/env bash
set -euo pipefail

MODE="default"
ELECTRON_BIN=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --check) MODE="check" ;;
    --startup) MODE="startup" ;;
    *) ELECTRON_BIN="$1" ;;
  esac
  shift
done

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

if [ "$MODE" = "startup" ]; then
  MAIN_JS_KB="$(du -sk out/main/index.js | awk '{print $1}')"
  RENDERER_JS_KB="$(du -sk out/renderer/assets/index-*.js | awk '{s+=$1} END {print s+0}')"
  RENDERER_CSS_KB="$(du -sk out/renderer/assets/index-*.css | awk '{s+=$1} END {print s+0}')"
  EAGER_YT=0
  if grep -qE 'require\(["'\'']youtubei\.js["'\'']\)' out/main/index.js; then
    EAGER_YT=1
  fi
  echo "profile=startup"
  echo "build_ms=${BUILD_MS}"
  echo "out_kb=${OUT_KB}"
  echo "main_js_kb=${MAIN_JS_KB}"
  echo "renderer_js_kb=${RENDERER_JS_KB}"
  echo "renderer_css_kb=${RENDERER_CSS_KB}"
  echo "eager_youtubei_require=${EAGER_YT}"

  BIN="${ELECTRON_BIN:-dist_electron/linux-unpacked/multichat}"
  if [ -x "$BIN" ]; then
    BENCH_CFG="$(mktemp -d)"
    trap 'rm -rf "$BENCH_CFG"' EXIT
    mkdir -p "$BENCH_CFG/multichat"
    cat > "$BENCH_CFG/multichat/settings.json" <<'EOF'
{"schemaVersion":2,"platforms":{"twitch":"shroud","youtube":"@mkbhd","x":""},"obsOverlay":{"enabled":false,"port":47821,"fontSize":16,"fadeSeconds":0,"showTimestamps":false,"chatBadges":{"twitch":true,"youtube":true,"x":true}},"appearance":{"fontSize":14,"showTimestamps":true,"maxBufferMessages":500,"hardwareAcceleration":true,"chatBadges":{"twitch":true,"youtube":true,"x":true}}}
EOF
    LAUNCH_NS="$(date +%s%N)"
    BENCH_OUT="$(XDG_CONFIG_HOME="$BENCH_CFG" MULTICHAT_BENCHMARK_STARTUP=1 "$BIN" 2>&1 || true)"
    DONE_NS="$(date +%s%N)"
    WALL_MS="$(( (DONE_NS - LAUNCH_NS) / 1000000 ))"
    echo "electron_wall_ms=${WALL_MS}"
    printf '%s\n' "$BENCH_OUT" | grep -E '^startup_(ready|show)_ms=' || true
  fi
  exit 0
fi

echo "profile=default"
echo "build_ms=${BUILD_MS}"
echo "build_s=${BUILD_S}"
echo "out_kb=${OUT_KB}"
echo "prod_deps=${PROD_DEPS}"
echo "glue_loc=${GLUE_LOC}"
echo "core_loc=${CORE_LOC}"
echo "glue_pct=${GLUE_PCT}%"

if [ "$MODE" = "check" ]; then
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
