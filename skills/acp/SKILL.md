---
name: acp
description: Show Billion Context compression status (/acp): token usage, context window ratio, compressed blocks, compressible ranges, and Antigravity wire-routing state. Use when the user types /acp or asks about context size, compression status, or foldable ranges.
---

# ACP Status (`/acp`)

Inspect the current Antigravity conversation's context compression status and optionally open the Billion Context dashboard.

## Steps

1. Call the `billion-context` MCP tool `acp_status` (no required arguments; it automatically resolves the active conversation ID from plugin hook state and falls back to local `transcript.jsonl` estimation if wire routing is in standby).
2. If the user wants the interactive visual panel or block tree, also call `open_context_panel` with `tab: "session"`.
3. Present a clear summary covering:
   - **Proxy & Routing State**: whether live wire compression (`CLOUD_CODE_URL` -> proxy) is active, pending restart, or in standby.
   - **Context Usage**: current tokens, window limit/percentage, and composition (`tool` / `text` / `summary`).
   - **Compression Blocks & Compressible Ranges**: existing blocks (`b1`, `b2`, ...) and any candidate ranges eligible for folding.
   - **Web UI Link** (when proxy is active).
4. If routing is in standby, briefly note they can run `/bili-setup` or `scripts/launch-antigravity.ps1` to enable live wire-level lossless compression.
