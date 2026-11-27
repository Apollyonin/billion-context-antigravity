# Billion Context for Antigravity

> **Notice**: This repository is an **AI-assisted port** of [`ranxianglei/billion-context`](https://github.com/ranxianglei/billion-context) adapted for **Google Antigravity**, with an added **fork-like Fresh Session Handoff** feature (Normal / Extreme handoff into a clean new session).

---

## Key Features

### 1. Official Direct · Zero-Proxy Safe Mode (Default)
- **Zero proxy & zero env mutation**: Runs in **Official Safe Mode** (`BILI_ENABLE_LEGACY_PROXY !== "1"`) by default — does not spawn local MITM proxies or modify `CLOUD_CODE_URL`, keeping Antigravity connected directly to Google's official upstream.
- **Official transcript telemetry**: Reads Antigravity's official `transcript.jsonl` (`PLANNER_RESPONSE` token usage and `CHECKPOINT` compaction boundaries) and passive lifecycle hooks (`SessionStart`, `PreInvocation`, `PostInvocation`, `Stop` -> `hooks/session-hook.mjs`) to monitor context occupancy accurately.
- **Dual-pane MCP App**: Renders `ui://billion-context/dashboard.html` in Antigravity's right auxiliary pane (`aux_pane`) and left sidebar for `/acp` status, `/acp-cache` ledger stats, archive search, and safe actions.

### 2. Added: Fork-like Fresh Session Handoff
- When context approaches the window limit and you want to carry key progress forward, the side pane provides **Normal Handoff · New Session** and **Extreme Handoff · New Session**:
  - `buildTranscriptHandoff` (`server/transcript-fallback.mjs`) distills structured context from the active `transcript.jsonl` (`normal` or `extreme` granularity);
  - `app_prepare_handoff` (`server/mcp-server.mjs`) and official MCP Apps SDK `app.sendMessage` (`_meta: { "com.google.antigravity/message": { target: "new" } }`) launch a clean new official session pre-seeded with the handoff brief.

### 3. Native `/compact` Copy Helper
- Provides one-click **Normal `/compact`** and **Extreme `/compact`** buttons (`app_prepare_compress`) that copy tailored `/compact ...` instructions to the clipboard (plus a selectable fallback box `#bc-compact-preview`). Paste (`Ctrl+V`) and press Enter in the chat box to trigger Antigravity's native compaction.

### 4. Legacy Proxy Code (Disabled by Default)
- `server/v1internal-bridge.mjs`, `server/proxy-manager.mjs`, `server/antigravity-models.mjs`, and `scripts/*.ps1` remain disabled unless `BILI_ENABLE_LEGACY_PROXY=1` is explicitly set.

---

## Installation & Verification

Install via **AGY Market** or clone into `~/.gemini/config/plugins/billion-context` (Windows: `%USERPROFILE%\.gemini\config\plugins\billion-context`), then enable `billion-context` in **Plugins Manager**.

For development from source:
```bash
npm install
npm run build:ui
npm test
```

---

## Attribution & License

Built on top of [`ranxianglei/billion-context`](https://github.com/ranxianglei/billion-context) (and [`ranxianglei/acp-kernel`](https://github.com/ranxianglei/acp-kernel)) using AI-assisted adaptation for Google Antigravity and fork-like session handoff extensions.

Licensed under the **MIT License + Additional Term (Attribution on Product Surfaces)** — see [`LICENSE`](./LICENSE).
