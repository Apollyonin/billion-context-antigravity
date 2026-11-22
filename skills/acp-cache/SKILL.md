---
name: acp-cache
description: Inspect prompt-cache hit rate, fold payback economics, and miss attribution (/acp-cache). Use when the user runs /acp-cache or asks about prompt cache hit rate, prefix cache misses, or token savings economics.
---

# ACP Cache Report (`/acp-cache`)

Reconcile prompt-cache hit rate and compression fold economics for the current or latest proxied session.

## Steps

1. Call the `billion-context` MCP tool `acp_cache` (pass `full: true` only if the user explicitly asks for the full line-by-line breakdown).
2. Present the `GRAND LEDGER`, `FOLD ECONOMICS`, and notable `LINE ITEMS`, plus the Web UI session link (`http://127.0.0.1:<port>/__bili/#/session/<id>`).
3. Help interpret the numbers concisely:
   - **96–99% hit rate**: healthy session (compression overhead itself is typically ≤ 2%).
   - **Lower hit rate**: check whether misses come from `new content`, `compress re-pay`, or `upstream-ttl-or-client-rewrite` (e.g., idle TTL expiration or model switching).
4. If no proxied session exists yet, explain that cache telemetry is recorded once Antigravity traffic routes through the `billion-context` proxy (see `/bili-setup`).
