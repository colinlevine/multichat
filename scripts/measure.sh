#!/usr/bin/env bash
set -euo pipefail

MODE="default"
SKIP_BUILD=0
ELECTRON_BIN=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --check) MODE="check" ;;
    --startup) MODE="startup" ;;
    --skip-build) SKIP_BUILD=1 ;;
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

BUILD_MS=0
BUILD_S=0
if [ "$SKIP_BUILD" -eq 0 ] || [ ! -f out/main/index.js ]; then
  rm -rf out
  START_MS="$(node -p 'Date.now()')"
  npm run build >/dev/null
  END_MS="$(node -p 'Date.now()')"
  BUILD_MS="$(( END_MS - START_MS ))"
  BUILD_S="$(( (BUILD_MS + 999) / 1000 ))"
fi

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

  ELECTRON_BIN="$ELECTRON_BIN" node -e '
    const { spawnSync } = require("node:child_process");
    const { existsSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
    const { tmpdir } = require("node:os");
    const { join, resolve } = require("node:path");

    let bin = process.env.ELECTRON_BIN || "";
    const args = [];
    if (!bin) {
      const unpacked = resolve("dist_electron/linux-unpacked/multichat");
      if (process.platform === "linux" && existsSync(unpacked)) {
        bin = unpacked;
      } else if (existsSync(resolve("node_modules/electron/path.txt")) || process.env.CI === "true") {
        try {
          const electronPath = require("electron");
          if (typeof electronPath === "string" && existsSync(electronPath)) {
            bin = electronPath;
            args.push(".");
          }
        } catch (err) {
          if (process.env.CI === "true") console.error(String(err));
        }
      }
    }
    if (!bin || !existsSync(bin)) process.exit(0);

    const userDataDir = mkdtempSync(join(tmpdir(), "multichat-startup-bench-"));
    try {
      writeFileSync(
        join(userDataDir, "settings.json"),
        JSON.stringify({
          schemaVersion: 2,
          platforms: { twitch: "shroud", youtube: "@mkbhd", x: "" },
          obsOverlay: {
            enabled: false,
            port: 47821,
            fontSize: 16,
            fadeSeconds: 0,
            showTimestamps: false,
            chatBadges: { twitch: true, youtube: true, x: true },
          },
          appearance: {
            fontSize: 14,
            showTimestamps: true,
            maxBufferMessages: 500,
            hardwareAcceleration: true,
            chatBadges: { twitch: true, youtube: true, x: true },
          },
        }),
      );

      let cmd = bin;
      let cmdArgs = [...args, `--user-data-dir=${userDataDir}`];
      const headlessLinux =
        process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
      if (headlessLinux) {
        cmdArgs.push("--no-sandbox");
        if (spawnSync("which", ["xvfb-run"]).status === 0) {
          cmd = "xvfb-run";
          cmdArgs = ["-a", bin, ...cmdArgs];
        }
      }

      const startMs = Date.now();
      const res = spawnSync(cmd, cmdArgs, {
        encoding: "utf8",
        timeout: 20_000,
        env: { ...process.env, MULTICHAT_BENCHMARK_STARTUP: "1" },
      });
      const wallMs = Date.now() - startMs;
      const combined = `${res.stdout || ""}\n${res.stderr || ""}`;
      const readyMatch = combined.match(/^startup_ready_ms=(\d+)/m);
      const showMatch = combined.match(/^startup_show_ms=(\d+)/m);
      if (showMatch) {
        console.log(`electron_wall_ms=${wallMs}`);
        if (readyMatch) console.log(`startup_ready_ms=${readyMatch[1]}`);
        console.log(`startup_show_ms=${showMatch[1]}`);
      } else if (process.env.CI === "true") {
        console.error(`launch probe exited status=${res.status} signal=${res.signal}`);
        if (combined.trim()) console.error(combined.trim().slice(0, 800));
      }
    } finally {
      rmSync(userDataDir, { recursive: true, force: true });
    }
  '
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
