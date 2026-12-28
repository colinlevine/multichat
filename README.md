# multichat

Minimal, Chatterino-inspired cross-platform desktop app that merges real-time read-only livestream chats from **Twitch**, **YouTube**, and **X** into one dark feed — with **7TV**, **BetterTTV**, and **FrankerFaceZ** emotes, chat badge icons, and an optional transparent **OBS Browser Source**.

## Features

- **Zero-friction setup:** Enter at least one handle on startup (Twitch, YouTube, or X) — no OAuth or API keys required. Add, edit, or remove platforms live anytime from **Channels / Settings** without interrupting unchanged streams.
- **Unified dark feed:** Compact Chatterino-style layout with platform icons, per-platform quick filter toggles, Super Chat / membership highlights, smart auto-scroll pause, and uncapped chat font scaling (starts at `20px` across the app).
- **Emotes & chat badges:** Native Twitch emotes, YouTube custom emojis, global + channel **7TV** (including zero-width stacking), **BetterTTV**, and **FrankerFaceZ** emotes, plus real **Twitch** global/channel badges (subscriber tiers, bits, event badges), **YouTube** member/role badges, and **X** badges — with independent per-platform badge toggles.
- **Optional OBS Browser Source:** Off by default. Enable in **Settings → OBS Browser Source** to start a loopback-only (`127.0.0.1`) transparent overlay server and copy its URL (`http://127.0.0.1:47821/overlay`) directly into OBS Studio, with live font size, fade timer, timestamp, and badge controls over SSE.

## Download & install

Pre-built binaries are published on the [GitHub Releases](https://github.com/colinlevine/multichat/releases) page for Windows, macOS, and Linux:

- **Windows (`x64`):** Download and run the `.exe` installer (`NSIS`) — or run the standalone portable `.exe` with no installation required. *(If Windows SmartScreen warns on an unsigned build, click **More info → Run anyway**.)*
- **macOS (`Apple Silicon arm64` / `Intel x64`):** Download the `.dmg` for your Mac architecture, open it, and drag **multichat** into **Applications**. *(On unsigned builds, right-click the app → **Open** the first time, or allow it under **System Settings → Privacy & Security**.)*
- **Linux (`x64`):**
  - **AppImage (any distro):**
    ```bash
    chmod +x multichat-*.AppImage
    ./multichat-*.AppImage
    ```
    *(On Ubuntu 22.04+/24.04+, install `libfuse2` if AppImages don't launch.)*
  - **Debian / Ubuntu / Mint (`.deb`):**
    ```bash
    sudo apt install ./multichat_*_amd64.deb
    ```
    Then launch **multichat** from your app menu or run `multichat` in a terminal.

## Development & building from source

Requires **Node.js `>= 22.12.0`** (`.nvmrc` is pinned to `22`).

```bash
npm install
npm run dev
```

### Verification & packaging

```bash
# Typecheck, ESLint (--max-warnings=0), Vitest suite, production build, and invariant checks
bash scripts/verify.sh

# Build & bundle-size budget check
bash scripts/measure.sh --check

# Local Linux unpacked Electron bundle smoke check
npm run package:linux
```

## Platform notes

- **Twitch:** Connects anonymously via IRC over WebSocket (`justinfan`) and reads `room-id` from `ROOMSTATE` to load channel 7TV/BTTV/FFZ emotes and Twitch channel badges (via Twitch public GQL with IVR.fi fallback).
- **YouTube:** Resolves a handle, channel URL, or direct live video URL via InnerTube (`youtubei.js`) and polls automatically while waiting for a channel to go live.
- **X:** Accepts either a handle or a direct `x.com/i/broadcasts/<id>` URL and streams real-time chat from `api.x.com/live-chat` (NDJSON) with zero login required.

## Architecture invariants

Enforced automatically by [`scripts/verify.sh`](scripts/verify.sh):

- **Strict Electron process isolation:** `src/renderer/` never imports `src/main/`, `electron`, or `node:*`; the main window runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true` behind the typed `window.multichat` preload bridge.
- **Single contract source of truth:** All shared types, IPC channels, normalization, and settings migrations live in `src/shared/types.ts` and `src/shared/validation.ts`.
- **Single emote & badge enrichment boundary:** Emote tokenization (`src/main/emotes/`) and Twitch badge resolution (`src/main/badges/`) run once in `ChatHub` (`src/main/chat/chat-hub.ts`) before broadcasting identical pre-enriched messages to both the desktop UI and the OBS overlay.
- **Loopback-only XSS-safe OBS server:** `src/main/obs/` binds strictly to `127.0.0.1`, stops cleanly when disabled, and renders overlay DOM nodes without `innerHTML`.
- **Zero native C++ addons:** Pure TypeScript/JS runtime dependencies (`react`, `react-dom`, `ws`, `youtubei.js`) for clean cross-platform `electron-builder` packaging.

## Cross-platform releases

[`.github/workflows/release.yml`](.github/workflows/release.yml) runs `bash scripts/verify.sh` and packages native builds across **Linux** (`AppImage`, `deb`), **Windows** (`nsis`, `portable`), and **macOS** (`dmg`, `zip` for `arm64` and `x64`) on `v*` tags or manual `workflow_dispatch`. Code signing secrets (`CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`) are optional; unsigned builds work out of the box.

## Current scope

- v1 is a read-only multi-platform chat viewer with a single unified feed (sending messages, Twitch/YouTube OAuth logins, Chatterino split-pane tabs, and 7TV/BTTV/FFZ user badges are out of scope).
- Windows and macOS installers are built and verified in GitHub Actions rather than cross-compiled on Linux.
