---
name: bili-setup
description: Diagnose and set up Antigravity wire-level lossless context compression routing on Windows (/bili-setup). Use when the user asks how to enable live compression, troubleshoot routing, launch Antigravity through the proxy, or roll back CLOUD_CODE_URL.
---

# Billion Context Setup & Doctor (`/bili-setup`)

Guide the user to activate, verify, or cleanly roll back live CloudCode `v1internal` wire compression for Antigravity Desktop and `agy` CLI.

## Architecture Note (`v1internal-bridge` + 1M Windows)

- Upstream `billion-context@0.1.216` omits the CloudCode `v1internal` outer envelope on preflight summarization / `acp-decide` side-calls and defaults `gemini-4-*` models to a 200K window.
- The Windows launch and setup scripts automatically:
  1. Run `server/antigravity-models.mjs` to declare `1,048,576`-token windows for `gemini-4-neon-*`, `gemini-4-hydrogen-*`, `gemini-4-argon-*`, `gemini-pro-orchestrator-neon`, and `gemini-3.5-*` in `~/.config/billion-context/billion-context.json`.
  2. Start `server/v1internal-bridge.mjs` on `127.0.0.1:18797` and point `CLOUD_CODE_URL` to `http://127.0.0.1:<biliPort>/bili/http://127.0.0.1:18797`, so preflight/side-calls are wrapped into valid CloudCode envelopes and unwrapped cleanly back to `bili`.

## Steps

1. Call `acp_proxy_control` with `action: "doctor"` to gather current diagnostics (Node version, bundled `billion-context` version, proxy health, `v1internal` bridge status, 1M model window configuration, `process` vs `HKCU` `CLOUD_CODE_URL`, and `Antigravity.exe` / `agy` paths).
2. Optionally open the setup tab in the interactive panel via `open_context_panel` with `tab: "setup"`.
3. Explain the two clean Windows activation modes (never mutate Windows environment variables unless the user explicitly asks you to run the script):
   - **Mode A — Zero-footprint per-launch wrapper (recommended to try first)**:
     - Single launch: `powershell -ExecutionPolicy Bypass -File "<PLUGIN_ROOT>\scripts\launch-antigravity.ps1"` (or pass `-Restart` to restart a running desktop instance cleanly).
     - Desktop shortcut: `powershell -ExecutionPolicy Bypass -File "<PLUGIN_ROOT>\scripts\setup-routing.ps1" -CreateShortcut`.
   - **Mode B — Persistent logon routing**:
     - Enable: `powershell -ExecutionPolicy Bypass -File "<PLUGIN_ROOT>\scripts\setup-routing.ps1" -Enable` (syncs 1M windows, starts bridge + proxy, adds hidden Startup `.vbs` launcher, backs up prior `CLOUD_CODE_URL`, sets User `CLOUD_CODE_URL`, then user restarts Antigravity once).
     - Rollback anytime: `powershell -ExecutionPolicy Bypass -File "<PLUGIN_ROOT>\scripts\setup-routing.ps1" -Disable`.
4. Remind the user that `scripts/doctor.ps1` can verify everything in one command from any PowerShell terminal.
