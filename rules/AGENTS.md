# Billion Context Rules (Official Safe Mode)

This plugin operates in **Official Safe Mode (Zero Proxy)** by default so Antigravity launches natively and communicates directly with Google upstream without MITM routing or account risk:

1. **Official Telemetry & Safe Mode Invariants**:
   - Context occupancy is monitored strictly via Antigravity's official `transcript.jsonl` (`PLANNER_RESPONSE` token usage + `CHECKPOINT` boundaries) and `hooks.json` (`SessionStart`, `PreInvocation`, `PostInvocation`, `Stop`).
   - Do **not** spawn or connect to local proxy processes, and do **not** instruct the user to set `CLOUD_CODE_URL` or use third-party launchers unless they explicitly request legacy proxy mode (`BILI_ENABLE_LEGACY_PROXY=1`).

2. **Native `/compact` & Fresh Session Handoff**:
   - Antigravity plugins cannot silently mutate the active conversation or programmatically trigger native `/compact` on the user's behalf.
   - Never claim you have executed `/compact` inside a reply; remind the user to paste/submit the copied `/compact ...` instruction directly in the chat composer, or use the sidebar's **Fresh Session Handoff** buttons (`app.sendMessage` with `target: "new"`) to continue in a clean official session.

3. **Output hygiene**:
   - Keep status summaries concise in the learner/user's language and cite exact clickable file links.
