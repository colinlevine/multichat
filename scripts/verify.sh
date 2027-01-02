#!/usr/bin/env bash
set -euo pipefail

# Prefer an installed nvm Node >= 22 if the default node on PATH is older than 22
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

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "ERROR: Node.js >= 22 is required (found $(node -v))" >&2
  exit 1
fi

if [ "${1:-}" != "--invariants-only" ]; then
  echo "==> Typecheck"
  npm run typecheck

  echo "==> Lint (warnings as errors)"
  npm run lint

  echo "==> Unit & integration tests"
  npm test

  echo "==> Production Electron build"
  npm run build
fi

echo "==> Architectural invariants"
if grep -rnE "from ['\"]((\.\./)+main/|electron|node:)" src/renderer/; then
  echo "ERROR: Renderer must not import from main, electron, or node:*" >&2
  exit 1
fi

if grep -rnE "7tv\.io|7tv\.app|betterttv\.net|frankerfacez\.com|gql\.twitch\.tv|api\.ivr\.fi|api\.github\.com" src/renderer/; then
  echo "ERROR: External emote, badge, and update API URLs must live strictly in src/main/" >&2
  exit 1
fi

if [ -d src/main/obs ]; then
  if grep -rnE "7tv\.io|7tv\.app|betterttv\.net|frankerfacez\.com|gql\.twitch\.tv|api\.ivr\.fi|api\.github\.com" src/main/obs/; then
    echo "ERROR: OBS overlay must not fetch external emote, badge, or update APIs directly" >&2
    exit 1
  fi
  if grep -rnE "0\.0\.0\.0" src/main/obs/; then
    echo "ERROR: OBS server must bind strictly to 127.0.0.1" >&2
    exit 1
  fi
fi

grep -q "contextIsolation: true" src/main/index.ts
grep -q "nodeIntegration: false" src/main/index.ts
grep -q "configureGraphics(" src/main/index.ts
[ -f install.sh ] || { echo "ERROR: install.sh must exist" >&2; exit 1; }
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) ;;
  *) [ -x install.sh ] || { echo "ERROR: install.sh must be executable" >&2; exit 1; } ;;
esac
bash -n install.sh

echo "All verification checks passed."
