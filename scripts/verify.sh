#!/usr/bin/env bash
set -euo pipefail

# Prefer nvm Node 22 if available and current node is older than 22
if [ -x "/home/colin/.nvm/versions/node/v22.18.0/bin/node" ]; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  if [ "$NODE_MAJOR" -lt 22 ]; then
    export PATH="/home/colin/.nvm/versions/node/v22.18.0/bin:$PATH"
  fi
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "ERROR: Node.js >= 22 is required (found $(node -v))" >&2
  exit 1
fi

echo "==> Typecheck"
npm run typecheck

echo "==> Lint (warnings as errors)"
npm run lint

echo "==> Unit & integration tests"
npm test

echo "==> Production Electron build"
npm run build

echo "==> Architectural invariants"
if grep -rnE "from ['\"]((\.\./)+main/|electron|node:)" src/renderer/; then
  echo "ERROR: Renderer must not import from main, electron, or node:*" >&2
  exit 1
fi

if grep -rnE "7tv\.io|7tv\.app|betterttv\.net|frankerfacez\.com|gql\.twitch\.tv|api\.ivr\.fi" src/renderer/; then
  echo "ERROR: Emote and badge API URLs must live strictly in src/main/emotes/ or src/main/badges/" >&2
  exit 1
fi

if [ -d src/main/obs ]; then
  if grep -rnE "7tv\.io|7tv\.app|betterttv\.net|frankerfacez\.com|gql\.twitch\.tv|api\.ivr\.fi" src/main/obs/; then
    echo "ERROR: OBS overlay must not fetch emote or badge APIs directly" >&2
    exit 1
  fi
  if grep -rnE "0\.0\.0\.0" src/main/obs/; then
    echo "ERROR: OBS server must bind strictly to 127.0.0.1" >&2
    exit 1
  fi
fi

grep -q "contextIsolation: true" src/main/index.ts
grep -q "nodeIntegration: false" src/main/index.ts

echo "All verification checks passed."
