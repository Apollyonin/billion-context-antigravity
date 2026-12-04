import fs from "node:fs";
import path from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { BiliClient, compactSessionDetail } from "./bili-client.mjs";
import { detectAntigravityVersion, resolveModelContextLimits } from "./antigravity-models.mjs";
import {
  discoverProxyOrigin,
  ensureProxyRunning,
  getManagedLogPath,
  getPluginDataDir,
  getPluginRoot,
  getRoutingDiagnostics,
  readActiveSession,
  readWindowsUserEnv,
  restartManagedProxy,
  stopManagedProxy,
} from "./proxy-manager.mjs";
import {
  analyzeLocalTranscript,
  buildTranscriptHandoff,
  discoverRecentBrainSessions,
  resolveAllAntigravityBrainRoots,
  resolveAntigravityBrainRoot,
  searchLocalTranscript,
} from "./transcript-fallback.mjs";

const APP_URI = "ui://billion-context/dashboard.html";
const SERVER_INFO = { name: "billion-context", version: "1.0.1" };
const SAFE_OFFICIAL_MODE = process.env.BILI_ENABLE_LEGACY_PROXY !== "1";

const META_INLINE = {
  ui: { resourceUri: APP_URI },
};

const META_PANEL = {
  ui: { resourceUri: APP_URI },
  "com.google.antigravity/ui": {
    entrypoints: [
      { type: "aux_pane", title: "Billion Context" },
      { type: "global", title: "Billion Context" },
    ],
  },
};

const META_APP_ONLY = {
  ui: { visibility: ["app"] },
};

const TOOLS = [
  {
    name: "open_context_panel",
    title: "Billion Context",
    description:
      "Open the interactive Billion Context dashboard (Side Pane or Global View) showing live context usage, compression block tree, prompt-cache ledger, config knobs, logs, and Antigravity routing diagnostics.",
    inputSchema: {
      type: "object",
      properties: {
        tab: {
          type: "string",
          enum: ["session", "overview", "sessions", "cache", "config", "logs", "setup"],
          description: "Initial dashboard tab to focus (optional).",
        },
        conversationId: {
          type: "string",
          description: "Antigravity conversation UUID to inspect (defaults to active conversation).",
        },
        sessionId: {
          type: "string",
          description: "Explicit billion-context session ID to inspect (optional).",
        },
      },
      additionalProperties: false,
    },
    _meta: META_PANEL,
  },
  {
    name: "acp_status",
    title: "ACP Context Status (/acp)",
    description:
      "Inspect current conversation context tokens, window ratio, compression blocks, compressible ranges, and Antigravity wire-routing status. Falls back to local transcript.jsonl estimation if the session is not yet routed through the proxy.",
    inputSchema: {
      type: "object",
      properties: {
        conversationId: {
          type: "string",
          description: "Antigravity conversation UUID (optional; defaults to current active session).",
        },
        fallbackLatest: {
          type: "boolean",
          description: "If current conversation is unrouted, also include latest active proxy session (default: true).",
        },
      },
      additionalProperties: false,
    },
    _meta: META_INLINE,
  },
  {
    name: "acp_cache",
    title: "ACP Prompt Cache Report (/acp-cache)",
    description:
      "Fetch the prompt-cache reconciliation ledger (GRAND LEDGER, FOLD ECONOMICS, LINE ITEMS) and hit-rate attribution for a session.",
    inputSchema: {
      type: "object",
      properties: {
        conversationId: {
          type: "string",
          description: "Antigravity conversation UUID (optional; defaults to current active session).",
        },
        sessionId: {
          type: "string",
          description: "Explicit billion-context session ID (optional).",
        },
        full: {
          type: "boolean",
          description: "Return full untruncated cache report text (default: false).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "acp_sessions",
    title: "List ACP Sessions",
    description:
      "List persisted and live billion-context sessions with token usage, cache hit percentage, compressed block count, and global savings overview.",
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "number",
          description: "Maximum number of sessions to return (default: 25, max: 100).",
        },
        query: {
          type: "string",
          description: "Optional filter string matching session ID, label, title, or model.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "acp_inspect_block",
    title: "Inspect Compressed Block or Message",
    description:
      "Inspect a session's compression block tree, read a compressed block summary (blockId), or read an archived original message (ref like m00012).",
    inputSchema: {
      type: "object",
      properties: {
        blockId: {
          type: "string",
          description: "Compressed block ID (e.g., b1). Omit both blockId and ref to list the block tree.",
        },
        ref: {
          type: "string",
          description: "Original folded message ref (e.g., m00012).",
        },
        sessionId: {
          type: "string",
          description: "Explicit billion-context session ID (optional).",
        },
        conversationId: {
          type: "string",
          description: "Antigravity conversation UUID (optional).",
        },
        view: {
          type: "string",
          enum: ["one", "full"],
          description: "Block content view mode: 'one' (single-tier) or 'full' (default: 'full').",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "acp_search_archive",
    title: "Search Compressed & Local Archive",
    description:
      "Search across compressed billion-context block summaries and (optionally) the active conversation's local transcript.jsonl.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Keyword or phrase to search for.",
        },
        conversationId: {
          type: "string",
          description: "Antigravity conversation UUID (optional).",
        },
        sessionId: {
          type: "string",
          description: "Explicit billion-context session ID (optional).",
        },
        includeLocalTranscript: {
          type: "boolean",
          description: "Also search local transcript.jsonl (default: true).",
        },
        limit: {
          type: "number",
          description: "Maximum matches to return (default: 15).",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "acp_proxy_control",
    title: "Proxy Control & Routing Diagnostics",
    description:
      "Check or control the managed billion-context proxy, inspect routing readiness (/bili-setup diagnostics), or read/update billion-context config knobs.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["status", "start", "restart", "doctor", "get_config", "set_config"],
          description: "Control or diagnostic action to execute.",
        },
        configPatch: {
          type: "object",
          description: "Partial config object for PUT /__bili/config when action='set_config' (e.g., { compress: { nudgeGrowthTokens: 50000 } }).",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  // --- App-only tools (hidden from model, callable by ui:// dashboard) ---
  {
    name: "app_fetch_dashboard",
    title: "Fetch Dashboard Snapshot",
    description: "App-only: fetch full dashboard snapshot.",
    inputSchema: {
      type: "object",
      properties: {
        tab: { type: "string" },
        conversationId: { type: "string" },
        sessionId: { type: "string" },
      },
      additionalProperties: false,
    },
    _meta: META_APP_ONLY,
  },
  {
    name: "app_fetch_session",
    title: "Fetch Session Details",
    description: "App-only: fetch session detail, tree, and cache report.",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string" },
      },
      required: ["sessionId"],
      additionalProperties: false,
    },
    _meta: META_APP_ONLY,
  },
  {
    name: "app_fetch_block",
    title: "Fetch Block or Message",
    description: "App-only: fetch compressed block content or original message ref.",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string" },
        blockId: { type: "string" },
        ref: { type: "string" },
        view: { type: "string", enum: ["one", "full"] },
      },
      required: ["sessionId"],
      additionalProperties: false,
    },
    _meta: META_APP_ONLY,
  },
  {
    name: "app_fetch_logs",
    title: "Fetch Proxy Logs",
    description: "App-only: fetch recent billion-context logs.",
    inputSchema: {
      type: "object",
      properties: {
        lines: { type: "number" },
        q: { type: "string" },
      },
      additionalProperties: false,
    },
    _meta: META_APP_ONLY,
  },
  {
    name: "app_save_config",
    title: "Save Proxy Config",
    description: "App-only: update billion-context configuration and reload.",
    inputSchema: {
      type: "object",
      properties: {
        patch: { type: "object" },
      },
      required: ["patch"],
      additionalProperties: false,
    },
    _meta: META_APP_ONLY,
  },
  {
    name: "app_proxy_action",
    title: "Execute Proxy Action",
    description: "App-only: start/restart proxy or run diagnostics.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["start", "restart", "doctor"] },
      },
      required: ["action"],
      additionalProperties: false,
    },
    _meta: META_APP_ONLY,
  },
  {
    name: "app_prepare_compress",
    title: "Prepare Compression Prompt",
    description: "App-only: build normal or extreme context compression prompt based on current routing mode.",
    inputSchema: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["normal", "extreme"] },
        lang: { type: "string", enum: ["zh", "en"] },
        conversationId: { type: "string" },
      },
      required: ["mode"],
      additionalProperties: false,
    },
    _meta: META_APP_ONLY,
  },
  {
    name: "app_prepare_handoff",
    title: "Prepare Fresh Session Handoff",
    description: "App-only: distill the active conversation transcript into a bounded handoff prompt for starting a fresh official session.",
    inputSchema: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["normal", "extreme"] },
        lang: { type: "string", enum: ["zh", "en"] },
        conversationId: { type: "string" },
      },
      required: ["mode"],
      additionalProperties: false,
    },
    _meta: META_APP_ONLY,
  },
];

function readDashboardHtml() {
  const custom = process.env.BILI_APP_HTML?.trim();
  const htmlPath = custom
    ? path.resolve(custom)
    : path.join(getPluginRoot(), "ui", "dist", "dashboard.html");
  if (fs.existsSync(htmlPath)) {
    return fs.readFileSync(htmlPath, "utf8");
  }
  return `<!doctype html><html><body style="font-family:system-ui;padding:16px;"><h3>Billion Context UI not built</h3><p>Expected bundle at <code>${htmlPath}</code>. Run <code>npm run build:ui</code> inside the plugin directory.</p></body></html>`;
}

function formatNum(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

async function getClient({ autoStart = false } = {}) {
  if (SAFE_OFFICIAL_MODE) {
    return { client: null, origin: null, reachable: false, disabledBySafeMode: true };
  }
  let found = await discoverProxyOrigin(700);
  if (!found.found && autoStart) {
    const started = await ensureProxyRunning({ autoStart: true });
    if (started.ok && started.origin) {
      return { client: new BiliClient(started.origin), origin: started.origin, reachable: true };
    }
    return { client: null, origin: null, reachable: false, error: started.error };
  }
  if (found.found && found.origin) {
    return { client: new BiliClient(found.origin), origin: found.origin, reachable: true };
  }
  return { client: null, origin: null, reachable: false };
}

function resolveBrainTranscriptPath(brainRoot, cid, pluginDataDir) {
  if (!cid || !/^[0-9a-zA-Z_-]+$/.test(cid)) return null;
  const roots = [
    ...(brainRoot ? [brainRoot] : []),
    ...resolveAllAntigravityBrainRoots(pluginDataDir),
  ];
  const seen = new Set();
  for (const rootDir of roots) {
    if (!rootDir || seen.has(rootDir)) continue;
    seen.add(rootDir);
    const logsDir = path.join(rootDir, cid, ".system_generated", "logs");
    for (const name of ["transcript.jsonl", "transcript_full.jsonl"]) {
      const p = path.join(logsDir, name);
      try {
        const st = fs.statSync(p);
        if (st.isFile() && st.size > 0) return p;
      } catch {
        // try next
      }
    }
  }
  return null;
}

function isPathInsideDir(parentDir, targetPath) {
  if (!parentDir || !targetPath) return false;
  const rel = path.relative(path.resolve(parentDir), path.resolve(targetPath));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function pickTranscriptForConversation(activeState, conversationId, brainRoot, recentConversations = [], pluginDataDir = null) {
  if (conversationId) {
    const fromRecent = activeState.recent?.[conversationId];
    if (fromRecent?.transcriptPath && fs.existsSync(fromRecent.transcriptPath)) {
      return fromRecent;
    }
    const brainItem = recentConversations.find((r) => r.conversationId === conversationId);
    const brainPath = brainItem?.transcriptPath || resolveBrainTranscriptPath(brainRoot, conversationId, pluginDataDir);
    if (brainPath) {
      return {
        conversationId,
        transcriptPath: brainPath,
        modelName: brainItem?.model || fromRecent?.modelName || null,
        updatedAt: brainItem?.updatedAtMs || fromRecent?.updatedAt || Date.now(),
        source: "antigravity-brain",
      };
    }
    return fromRecent || null;
  }

  const hookCur = activeState.current?.conversationId ? activeState.current : null;
  const latestBrain = recentConversations[0] || null;

  if (hookCur && hookCur.transcriptPath && fs.existsSync(hookCur.transcriptPath)) {
    // Keep isolated hook test/custom transcripts outside brainRoot deterministic;
    // within brainRoot, let a strictly newer Antigravity transcript win (>2s) in case the user switched tabs without sending a turn.
    const hookInsideBrain = isPathInsideDir(brainRoot, hookCur.transcriptPath);
    const hookAt = typeof hookCur.updatedAt === "number" ? hookCur.updatedAt : 0;
    if (!hookInsideBrain || !latestBrain || hookAt >= latestBrain.updatedAtMs - 2000) {
      return hookCur;
    }
  }

  if (latestBrain) {
    return {
      conversationId: latestBrain.conversationId,
      transcriptPath: latestBrain.transcriptPath,
      modelName: latestBrain.model || null,
      updatedAt: latestBrain.updatedAtMs,
      source: "antigravity-brain",
    };
  }

  return hookCur || null;
}

function buildActiveContextPayload({
  conversationId,
  sessionHookInfo,
  localTranscript,
  compactedDetail,
  targetSid,
  matchedExact,
  requestedSid,
  treeRes,
}) {
  if (compactedDetail && (requestedSid || matchedExact)) {
    const model =
      compactedDetail.model || localTranscript?.model || sessionHookInfo?.modelName || null;
    const limits = resolveModelContextLimits(model);
    const ctxTokens =
      typeof compactedDetail.contextTokens === "number"
        ? compactedDetail.contextTokens
        : (localTranscript?.contextTokens ?? null);
    const ctxWin = compactedDetail.contextWindow || compactedDetail.contextLimit || limits.hostSessionWindow || null;
    const apiWin = limits.apiContextWindow || compactedDetail.contextWindow || null;
    return {
      telemetrySource: "wire-proxy",
      hasOfficialTelemetry: true,
      conversationId,
      sessionId: targetSid,
      model,
      title: compactedDetail.title || localTranscript?.title || null,
      contextTokens: ctxTokens,
      contextWindow: ctxWin,
      apiContextWindow: apiWin,
      windowSource: compactedDetail.contextWindow ? "wire-proxy" : limits.windowSource,
      usedPct:
        ctxWin > 0 && typeof ctxTokens === "number" ? Number(((ctxTokens / ctxWin) * 100).toFixed(1)) : null,
      apiUsedPct:
        apiWin > 0 && typeof ctxTokens === "number" ? Number(((ctxTokens / apiWin) * 100).toFixed(1)) : null,
      remainingTokens:
        ctxWin > 0 && typeof ctxTokens === "number" ? Math.max(0, ctxWin - ctxTokens) : null,
      cachedTokens: compactedDetail.cachedTokens ?? localTranscript?.cachedTokens ?? null,
      uncachedTokens:
        localTranscript?.uncachedTokens ??
        (typeof compactedDetail.inputTokens === "number" && typeof compactedDetail.cachedTokens === "number"
          ? Math.max(0, compactedDetail.inputTokens - compactedDetail.cachedTokens)
          : null),
      inputTokens: compactedDetail.inputTokens ?? null,
      cacheHitPct: compactedDetail.cacheHitPct ?? localTranscript?.latestCacheHitPct ?? null,
      sessionCacheHitPct: localTranscript?.sessionCacheHitPct ?? compactedDetail.cacheHitPct ?? null,
      blocks: compactedDetail.blocks ?? treeRes?.blocks?.length ?? 0,
      tokensSaved: compactedDetail.tokensSaved ?? 0,
      savedUsd: compactedDetail.savedUsd ?? null,
      requests: compactedDetail.requests ?? localTranscript?.measuredRequests ?? 0,
      compactions: localTranscript?.compactions ?? 0,
      lastTimestamp: localTranscript?.lastTimestamp || null,
    };
  }

  if (localTranscript && !localTranscript.error) {
    return {
      telemetrySource: localTranscript.telemetrySource,
      hasOfficialTelemetry: Boolean(localTranscript.hasOfficialTelemetry),
      conversationId,
      sessionId: null,
      model: localTranscript.model || sessionHookInfo?.modelName || null,
      title: localTranscript.title || null,
      contextTokens: localTranscript.contextTokens,
      contextWindow: localTranscript.contextWindow,
      apiContextWindow: localTranscript.apiContextWindow,
      windowSource: localTranscript.windowSource,
      usedPct: localTranscript.usedPct,
      apiUsedPct: localTranscript.apiUsedPct,
      remainingTokens: localTranscript.remainingTokens,
      cachedTokens: localTranscript.cachedTokens,
      uncachedTokens: localTranscript.uncachedTokens,
      inputTokens:
        typeof localTranscript.cachedTokens === "number" && typeof localTranscript.uncachedTokens === "number"
          ? localTranscript.cachedTokens + localTranscript.uncachedTokens
          : null,
      cacheHitPct: localTranscript.latestCacheHitPct,
      sessionCacheHitPct: localTranscript.sessionCacheHitPct,
      blocks: 0,
      tokensSaved: 0,
      savedUsd: null,
      requests: localTranscript.measuredRequests || localTranscript.plannerTurns || 0,
      compactions: localTranscript.compactions ?? 0,
      lastTimestamp: localTranscript.lastTimestamp || null,
    };
  }

  return null;
}

function buildSafeModeDiagnostics() {
  const procCloudUrl = process.env.CLOUD_CODE_URL?.trim() || null;
  const userCloudUrl = readWindowsUserEnv("CLOUD_CODE_URL");
  return {
    nodeVersion: process.version,
    nodeSupported: true,
    officialSafeMode: true,
    antigravityVersion: detectAntigravityVersion(),
    proxy: { reachable: false, origin: null, source: "disabled-official-safe-mode" },
    routing: {
      wireRoutingActive: false,
      pendingRestart: false,
      processCloudCodeUrl: procCloudUrl,
      userCloudCodeUrl: userCloudUrl,
      directOfficialUpstream: !procCloudUrl && !userCloudUrl,
    },
  };
}

async function buildDashboardPayload(args = {}) {
  const requestedTab = typeof args.tab === "string" ? args.tab : undefined;
  const activeState = readActiveSession();
  const explicitCid =
    typeof args.conversationId === "string" && args.conversationId.trim() ? args.conversationId.trim() : null;
  const requestedSid = typeof args.sessionId === "string" && args.sessionId.trim() ? args.sessionId.trim() : null;
  const allowFallbackLatest = args.allowFallbackLatest === true;

  const pluginDataDir = getPluginDataDir();
  const brainRoot = resolveAntigravityBrainRoot(pluginDataDir);
  const recentConversations = discoverRecentBrainSessions({ pluginDataDir, limit: 10 });
  const sessionHookInfo = pickTranscriptForConversation(activeState, explicitCid, brainRoot, recentConversations, pluginDataDir);
  const requestedCid = explicitCid || sessionHookInfo?.conversationId || null;

  const localTranscript = sessionHookInfo?.transcriptPath
    ? analyzeLocalTranscript(sessionHookInfo.transcriptPath, {
        fallbackModel: sessionHookInfo?.modelName || null,
      })
    : null;

  if (SAFE_OFFICIAL_MODE) {
    const diagnostics = buildSafeModeDiagnostics();
    const activeContext = buildActiveContextPayload({
      conversationId: requestedCid,
      sessionHookInfo,
      localTranscript,
      compactedDetail: null,
      targetSid: null,
      matchedExact: false,
      requestedSid: null,
      treeRes: null,
    });
    return {
      officialSafeMode: true,
      initialTab: requestedTab || "session",
      proxyReachable: false,
      proxyOrigin: null,
      diagnostics,
      conversationId: requestedCid,
      sessionHookInfo,
      localTranscript,
      activeContext,
      recentConversations,
      overview: null,
      sessions: [],
      selectedSessionId: null,
      matchedExact: false,
      pluginStatus: null,
      sessionDetail: null,
      sessionTree: null,
      cacheReport: null,
      config: null,
    };
  }

  const [{ client, origin, reachable, error: proxyError }, diagnostics] = await Promise.all([
    getClient({ autoStart: true }),
    getRoutingDiagnostics(),
  ]);

  if (!reachable || !client) {
    const activeContext = buildActiveContextPayload({
      conversationId: requestedCid,
      sessionHookInfo,
      localTranscript,
      compactedDetail: null,
      targetSid: null,
      matchedExact: false,
      requestedSid: null,
      treeRes: null,
    });
    return {
      officialSafeMode: false,
      initialTab: requestedTab || (activeContext ? "session" : "setup"),
      proxyReachable: false,
      proxyOrigin: null,
      proxyError: proxyError || "Proxy unreachable",
      diagnostics,
      conversationId: requestedCid,
      sessionHookInfo,
      localTranscript,
      activeContext,
      recentConversations,
      overview: null,
      sessions: [],
      selectedSessionId: null,
      matchedExact: false,
      pluginStatus: null,
      sessionDetail: null,
      sessionTree: null,
      cacheReport: null,
      config: null,
    };
  }

  const [overviewRes, resolved, configRes] = await Promise.all([
    client.getOverview().catch(() => null),
    client.resolveBiliSession(requestedCid, { allowFallbackLatest }).catch(() => ({
      biliSessionId: null,
      matchedExact: false,
      sessionSummary: null,
      allSessions: [],
      pluginStatus: null,
    })),
    client.getConfig().catch(() => null),
  ]);

  const targetSid = requestedSid || (resolved.matchedExact || allowFallbackLatest ? resolved.biliSessionId : null);
  const [detailRaw, treeRes, cacheRes] = targetSid
    ? await Promise.all([
        client.getSessionDetail(targetSid).catch(() => null),
        client.getSessionTree(targetSid).catch(() => null),
        client.getCacheReport(targetSid).catch(() => null),
      ])
    : [null, null, null];

  const sessionsList = (resolved.allSessions || [])
    .slice()
    .sort((a, b) => (Date.parse(b.lastSeen || "") || 0) - (Date.parse(a.lastSeen || "") || 0))
    .slice(0, 80);

  const compactedDetail = compactSessionDetail(detailRaw);
  const matchedExact = Boolean(resolved.matchedExact || (requestedSid && resolved.biliSessionId === requestedSid));
  const activeContext = buildActiveContextPayload({
    conversationId: requestedCid,
    sessionHookInfo,
    localTranscript,
    compactedDetail,
    targetSid,
    matchedExact,
    requestedSid,
    treeRes,
  });

  return {
    officialSafeMode: false,
    initialTab: requestedTab || "session",
    proxyReachable: true,
    proxyOrigin: origin,
    webUiUrl: targetSid ? `${origin}/__bili/#/session/${encodeURIComponent(targetSid)}` : `${origin}/__bili/`,
    diagnostics,
    conversationId: requestedCid,
    sessionHookInfo,
    localTranscript,
    activeContext,
    recentConversations,
    overview: overviewRes,
    sessions: sessionsList,
    selectedSessionId: targetSid,
    matchedExact,
    pluginStatus: resolved.matchedExact || allowFallbackLatest ? resolved.pluginStatus : null,
    sessionDetail: compactedDetail,
    sessionTree: treeRes,
    cacheReport: cacheRes?.reports?.[0]?.report || null,
    config: configRes
      ? {
          path: configRes.path,
          compress: configRes.compress,
          passthrough: configRes.passthrough,
          upstreamProxyMode: configRes.upstreamProxyMode,
          upstreamProxy: configRes.upstreamProxy,
          parseError: configRes.parseError || null,
        }
      : null,
  };
}

function formatAcpStatusText(payload) {
  const lines = [];
  const routed = payload.diagnostics?.routing?.wireRoutingActive || payload.matchedExact;
  lines.push("[acp-status]");
  if (payload.officialSafeMode) {
    lines.push("MODE: OFFICIAL DIRECT MODE (Zero Proxy)");
    lines.push("ANTIGRAVITY ROUTING: DIRECT UPSTREAM (100% official launch)");
  } else {
    lines.push(
      `PROXY: ${payload.proxyReachable ? `${payload.proxyOrigin} (billion-context ${payload.diagnostics?.biliVersion || ""})` : "OFFLINE"}`
    );
    lines.push(
      `ANTIGRAVITY ROUTING: ${
        routed
          ? "ACTIVE (CloudCode v1internal -> bili proxy)"
          : payload.diagnostics?.routing?.pendingRestart
            ? "PENDING RESTART (HKCU CLOUD_CODE_URL set; restart Antigravity once)"
            : "STANDBY (direct to upstream; run launch-antigravity.ps1 or /bili-setup to enable wire compression)"
      }`
    );
  }
  if (payload.conversationId) {
    lines.push(`CONVERSATION ID: ${payload.conversationId}`);
  }

  if (payload.pluginStatus?.panel && payload.matchedExact) {
    lines.push("");
    lines.push(payload.pluginStatus.panel);
  } else if (payload.sessionDetail && payload.matchedExact) {
    const d = payload.sessionDetail;
    const win = d.contextWindow || d.contextLimit || payload.activeContext?.contextWindow || 0;
    const pct = win > 0 ? `${((d.contextTokens / win) * 100).toFixed(1)}%` : "—";
    lines.push(`SESSION: ${d.id}${d.title ? ` (${d.title})` : ""}`);
    lines.push(
      `CONTEXT: ${formatNum(d.contextTokens)} tok${win ? ` / ${formatNum(win)} (${pct})` : ""} | BLOCKS: ${d.blocks ?? 0} | SAVED: ${formatNum(d.tokensSaved ?? 0)} | CACHE HIT: ${d.cacheHitPct !== null && d.cacheHitPct !== undefined ? `${d.cacheHitPct}%` : "—"}`
    );
  } else {
    if (payload.localTranscript && !payload.localTranscript.error) {
      const lt = payload.localTranscript;
      lines.push("");
      if (lt.hasOfficialTelemetry) {
        lines.push(`OFFICIAL TRANSCRIPT TELEMETRY (${lt.model || "unknown model"}):`);
        const winText = lt.contextWindow ? ` / ${formatNum(lt.contextWindow)} (${lt.usedPct}%)` : "";
        lines.push(
          `  Context: ${formatNum(lt.contextTokens)} tok${winText} | Cache Hit: ${lt.latestCacheHitPct ?? "—"}% | Compactions: ${lt.compactions ?? 0}`
        );
        lines.push(
          `  Latest Request: uncached ${formatNum(lt.uncachedTokens)} | cached ${formatNum(lt.cachedTokens)} | output ${formatNum(lt.lastOutputTokens)} (${lt.measuredRequests} measured reqs)`
        );
      } else {
        lines.push("LOCAL TRANSCRIPT ESTIMATE (current session not yet routed through bili proxy):");
        lines.push(
          `  Steps: ${lt.steps} (${lt.userMessages} user, ${lt.plannerTurns} planner, ${lt.toolSteps} tool steps)`
        );
        lines.push(
          `  Est. Tokens: ~${formatNum(lt.breakdown.totalEstimatedTokens)} (text ${formatNum(lt.breakdown.textTokens)} | tools ${formatNum(lt.breakdown.toolTokens)} | thinking ${formatNum(lt.breakdown.thinkingTokens)})`
        );
      }
    }
    if (payload.pluginStatus?.panel) {
      lines.push("");
      lines.push(`LATEST PROXIED SESSION (${payload.selectedSessionId || "latest"}):`);
      lines.push(payload.pluginStatus.panel);
    }
  }

  if (payload.webUiUrl) {
    lines.push(`Web UI: ${payload.webUiUrl}`);
  }
  lines.push("[/acp-status]");
  return lines.join("\n");
}

function readTailFallbackLog(filePath, maxLines = 120) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  try {
    const text = fs.readFileSync(filePath, "utf8");
    const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
    return lines.slice(-maxLines);
  } catch {
    return [];
  }
}

async function handleToolCall(name, args = {}) {
  switch (name) {
    case "open_context_panel": {
      const payload = await buildDashboardPayload(args);
      return {
        content: [{ type: "text", text: formatAcpStatusText(payload) }],
        structuredContent: payload,
      };
    }

    case "acp_status": {
      const allowFallback = args.fallbackLatest !== false;
      const payload = await buildDashboardPayload({
        tab: "session",
        conversationId: args.conversationId,
        allowFallbackLatest: allowFallback,
      });
      return {
        content: [{ type: "text", text: formatAcpStatusText(payload) }],
        structuredContent: payload,
      };
    }

    case "acp_cache": {
      if (SAFE_OFFICIAL_MODE) {
        const activeState = readActiveSession();
        const pluginDataDir = getPluginDataDir();
        const brainRoot = resolveAntigravityBrainRoot(pluginDataDir);
        const recentConversations = discoverRecentBrainSessions({ pluginDataDir, limit: 6 });
        const explicitCid =
          typeof args.conversationId === "string" && args.conversationId.trim() ? args.conversationId.trim() : null;
        const hookInfo = pickTranscriptForConversation(activeState, explicitCid, brainRoot, recentConversations, pluginDataDir);
        const cid = explicitCid || hookInfo?.conversationId || null;
        const lt = hookInfo?.transcriptPath
          ? analyzeLocalTranscript(hookInfo.transcriptPath, { fallbackModel: hookInfo?.modelName || null })
          : null;
        const totals = lt?.sessionTotals || null;
        const lines = [
          `Mode: Official Direct Mode (Zero Proxy)`,
          `Conversation: ${cid || "(unknown)"}`,
          lt && lt.hasOfficialTelemetry
            ? [
                `Model: ${lt.model || "unknown"}`,
                `Latest Request Cache Hit: ${lt.latestCacheHitPct ?? "—"}% (cached ${formatNum(lt.cachedTokens)} / total ${formatNum(lt.contextTokens)}, uncached ${formatNum(lt.uncachedTokens)})`,
                `Session Weighted Cache Hit: ${lt.sessionCacheHitPct ?? "—"}% across ${lt.measuredRequests} request(s)`,
                `Cumulative Input: ${formatNum(totals?.inputTokens)} | Cached Read: ${formatNum(totals?.cachedTokens)} | Uncached: ${formatNum(totals?.uncachedTokens)} | Output: ${formatNum(totals?.outputTokens)}`,
              ].join("\n")
            : "No API prompt-cache telemetry recorded in the active transcript yet.",
        ];
        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: {
            ok: true,
            officialSafeMode: true,
            conversationId: cid,
            model: lt?.model || null,
            latestCacheHitPct: lt?.latestCacheHitPct ?? null,
            sessionCacheHitPct: lt?.sessionCacheHitPct ?? null,
            cachedTokens: lt?.cachedTokens ?? null,
            uncachedTokens: lt?.uncachedTokens ?? null,
            contextTokens: lt?.contextTokens ?? null,
            sessionTotals: totals,
          },
        };
      }
      const { client, origin, reachable, error } = await getClient({ autoStart: true });
      if (!reachable || !client) {
        return {
          content: [{ type: "text", text: `bili proxy unreachable: ${error || "not running"}` }],
          isError: true,
        };
      }
      const activeState = readActiveSession();
      const cid =
        (typeof args.conversationId === "string" && args.conversationId.trim()) ||
        activeState.current?.conversationId ||
        null;
      let sid = typeof args.sessionId === "string" && args.sessionId.trim() ? args.sessionId.trim() : null;
      let matchedExact = Boolean(sid);
      if (!sid) {
        const res = await client.resolveBiliSession(cid, { allowFallbackLatest: true });
        sid = res.biliSessionId;
        matchedExact = res.matchedExact;
      }
      if (!sid) {
        return {
          content: [
            {
              type: "text",
              text: "No billion-context proxied sessions found yet. Launch Antigravity with scripts/launch-antigravity.ps1 or enable routing via /bili-setup to collect prompt-cache telemetry.",
            },
          ],
          structuredContent: { ok: false, reason: "no-sessions", origin },
        };
      }
      const reportRes = await client.getCacheReport(sid);
      const entry = reportRes?.reports?.[0];
      if (!entry) {
        return {
          content: [{ type: "text", text: `No cache report available for session ${sid}.` }],
          structuredContent: { ok: false, sessionId: sid, origin },
        };
      }
      const webUrl = `${origin}/__bili/#/session/${encodeURIComponent(entry.id)}`;
      let reportText = String(entry.report || "");
      if (!args.full && reportText.length > 12000) {
        reportText =
          reportText.slice(0, 12000) +
          "\n\n...(truncated; pass full=true or open Web UI for every line item)";
      }
      const header = [
        `Session: ${entry.id}${matchedExact ? " (matched current conversation)" : " (latest proxied session)"}`,
        `Web UI: ${webUrl}`,
        "",
        reportText,
      ].join("\n");
      return {
        content: [{ type: "text", text: header }],
        structuredContent: {
          ok: true,
          sessionId: entry.id,
          matchedExact,
          webUiUrl: webUrl,
          report: reportText,
        },
      };
    }

    case "acp_sessions": {
      if (SAFE_OFFICIAL_MODE) {
        const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 100);
        const pluginDataDir = getPluginDataDir();
        const rawList = discoverRecentBrainSessions({ pluginDataDir, limit });
        const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
        const sessions = q
          ? rawList.filter((s) =>
              `${s.conversationId || ""} ${s.title || ""} ${s.model || ""}`.toLowerCase().includes(q)
            )
          : rawList;
        const summaryLines = [
          "Official Direct Mode · Local Antigravity Sessions",
          "",
          sessions.length === 0
            ? "No local Antigravity transcripts found."
            : sessions
                .map(
                  (s) =>
                    `- ${s.conversationId} | ${s.title || "untitled"} | ${s.model || "?"} | ctx=${formatNum(s.contextTokens)}${s.contextWindow ? ` / ${formatNum(s.contextWindow)} (${s.usedPct}%)` : ""}`
                )
                .join("\n"),
        ];
        return {
          content: [{ type: "text", text: summaryLines.join("\n") }],
          structuredContent: {
            officialSafeMode: true,
            total: sessions.length,
            sessions,
          },
        };
      }
      const { client, origin, reachable, error } = await getClient({ autoStart: true });
      if (!reachable || !client) {
        return {
          content: [{ type: "text", text: `bili proxy unreachable: ${error || "not running"}` }],
          isError: true,
        };
      }
      const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 100);
      const [overviewRes, sessionsRes] = await Promise.all([
        client.getOverview().catch(() => null),
        client.getSessions({ q: args.query, page: 1, pageSize: limit }).catch(() => null),
      ]);
      const sessions = Array.isArray(sessionsRes?.sessions) ? sessionsRes.sessions.slice(0, limit) : [];
      const ov = overviewRes?.overview;
      const summaryLines = [
        `billion-context @ ${origin} (v${overviewRes?.version || "?"})`,
        ov
          ? `Overview: ${ov.sessions} sessions (${ov.live} live) | ${ov.requests} requests | Saved: ${formatNum(ov.tokensSaved)} tok | Folds: ${ov.foldsTotal ?? 0}`
          : "Overview unavailable",
        "",
        sessions.length === 0
          ? "No proxied sessions recorded yet."
          : sessions
              .map(
                (s) =>
                  `- ${s.id} | ${s.title || s.label || "untitled"} | ${s.model || "?"} | ctx=${formatNum(s.contextTokens)} | blocks=${s.blocks ?? 0} | hit=${s.cacheHitPct ?? "—"}% | reqs=${s.requests ?? 0}`
              )
              .join("\n"),
      ];
      return {
        content: [{ type: "text", text: summaryLines.join("\n") }],
        structuredContent: {
          origin,
          overview: ov || null,
          total: sessionsRes?.total ?? sessions.length,
          sessions,
        },
      };
    }

    case "acp_inspect_block": {
      if (SAFE_OFFICIAL_MODE) {
        return {
          content: [
            {
              type: "text",
              text: "Official Safe Mode reads Antigravity native transcripts and CHECKPOINT boundaries directly without proxy-injected blocks. Use `acp_search_archive` to search conversation history or `acp_status` for context occupancy.",
            },
          ],
          structuredContent: {
            ok: false,
            officialSafeMode: true,
            reason: "native-mode-no-proxy-blocks",
          },
        };
      }
      const { client, origin, reachable, error } = await getClient({ autoStart: true });
      if (!reachable || !client) {
        return {
          content: [{ type: "text", text: `bili proxy unreachable: ${error || "not running"}` }],
          isError: true,
        };
      }
      const activeState = readActiveSession();
      const cid =
        (typeof args.conversationId === "string" && args.conversationId.trim()) ||
        activeState.current?.conversationId ||
        null;
      let sid = typeof args.sessionId === "string" && args.sessionId.trim() ? args.sessionId.trim() : null;
      if (!sid) {
        const res = await client.resolveBiliSession(cid, { allowFallbackLatest: true });
        sid = res.biliSessionId;
      }
      if (!sid) {
        return {
          content: [{ type: "text", text: "No billion-context session available to inspect." }],
          isError: true,
        };
      }

      if (args.ref) {
        const msg = await client.getMessage(sid, args.ref);
        if (!msg?.ok) {
          return {
            content: [{ type: "text", text: `Message ${args.ref} not found in ${sid}: ${msg?.reason || "unknown"}` }],
            structuredContent: { ok: false, sessionId: sid, ref: args.ref, detail: msg },
          };
        }
        return {
          content: [
            {
              type: "text",
              text: `[${sid} / ${msg.ref} (${msg.role}${msg.toolName ? `:${msg.toolName}` : ""})]\n\n${msg.text}`,
            },
          ],
          structuredContent: { ...msg, sessionId: sid, origin },
        };
      }

      if (args.blockId) {
        const view = args.view === "one" ? "one" : "full";
        const blk = await client.getBlockContent(sid, args.blockId, view);
        if (!blk?.ok) {
          return {
            content: [{ type: "text", text: `Block ${args.blockId} not found in ${sid}: ${blk?.reason || "unknown"}` }],
            structuredContent: { ok: false, sessionId: sid, blockId: args.blockId, detail: blk },
          };
        }
        return {
          content: [
            {
              type: "text",
              text: `[${sid} / Block ${blk.blockId} (${view}, ${blk.count} msgs)]\n\n${blk.text}`,
            },
          ],
          structuredContent: { ...blk, sessionId: sid, origin },
        };
      }

      const tree = await client.getSessionTree(sid);
      const blocks = Array.isArray(tree?.blocks) ? tree.blocks : [];
      const text =
        blocks.length === 0
          ? `Session ${sid} has no compressed blocks yet.`
          : [
              `Compression Block Tree for ${sid} (${blocks.length} blocks):`,
              ...blocks.map(
                (b) =>
                  `- ${b.blockId} [T${b.tier}] ${b.active ? "ACTIVE" : "folded"} ${b.startRef && b.endRef ? `${b.startRef}–${b.endRef}` : ""}${b.parentBlockId ? ` -> parent:${b.parentBlockId}` : ""}${b.directBlockIds?.length ? ` (children: ${b.directBlockIds.join(",")})` : ""}`
              ),
            ].join("\n");
      return {
        content: [{ type: "text", text }],
        structuredContent: { ok: true, sessionId: sid, origin, blocks },
      };
    }

    case "acp_search_archive": {
      const query = String(args.query || "").trim();
      const limit = Math.min(Math.max(Number(args.limit) || 15, 1), 50);
      const activeState = readActiveSession();
      const pluginDataDir = getPluginDataDir();
      const brainRoot = resolveAntigravityBrainRoot(pluginDataDir);
      const recentConversations = discoverRecentBrainSessions({ pluginDataDir, limit: 6 });
      const explicitCid = typeof args.conversationId === "string" && args.conversationId.trim() ? args.conversationId.trim() : null;
      const hookInfo = pickTranscriptForConversation(activeState, explicitCid, brainRoot, recentConversations, pluginDataDir);
      const cid = explicitCid || hookInfo?.conversationId || null;

      const { client, origin, reachable } = await getClient({ autoStart: false });
      let biliMatches = [];
      let searchedSid = typeof args.sessionId === "string" && args.sessionId.trim() ? args.sessionId.trim() : null;
      if (reachable && client) {
        if (!searchedSid && cid) {
          const resolved = await client.resolveBiliSession(cid, { allowFallbackLatest: false }).catch(() => null);
          searchedSid = resolved?.biliSessionId || null;
        }
        const res = await client.searchSessionArchive(query, searchedSid, limit).catch(() => ({ matches: [] }));
        biliMatches = res.matches || [];
      }

      let localMatches = [];
      if (args.includeLocalTranscript !== false && hookInfo?.transcriptPath) {
        localMatches = searchLocalTranscript(hookInfo.transcriptPath, query, limit);
      }

      const combined = [...biliMatches, ...localMatches].slice(0, limit);
      const text =
        combined.length === 0
          ? `No matches found for "${query}".`
          : combined
              .map((m, idx) =>
                m.source.startsWith("bili")
                  ? `${idx + 1}. [${m.source}] session=${m.sessionId}${m.blockId ? ` block=${m.blockId}` : ""}${m.span ? ` (${m.span})` : ""}\n   ${m.snippet}`
                  : `${idx + 1}. [local-transcript] step=${m.stepIndex} (${m.type})\n   ${m.snippet}`
              )
              .join("\n\n");
      return {
        content: [{ type: "text", text }],
        structuredContent: {
          query,
          origin,
          biliMatchCount: biliMatches.length,
          localMatchCount: localMatches.length,
          matches: combined,
        },
      };
    }

    case "acp_proxy_control": {
      const action = String(args.action || "status");
      if (SAFE_OFFICIAL_MODE) {
        const diag = buildSafeModeDiagnostics();
        const warning =
          diag.routing.processCloudCodeUrl || diag.routing.userCloudCodeUrl
            ? "WARNING: CLOUD_CODE_URL is currently set! Unset it to avoid routing Antigravity traffic through third-party proxies."
            : "Routing: 100% Official Direct Upstream (CLOUD_CODE_URL unset).";
        const note =
          action === "start" || action === "restart"
            ? "Proxy auto-spawning is DISABLED in Official Safe Mode (set BILI_ENABLE_LEGACY_PROXY=1 only if you explicitly want legacy proxy mode).\n\n"
            : "";
        const lines = [
          note + `Node: ${diag.nodeVersion}`,
          `Mode: Official Safe Mode (Zero Proxy)`,
          `Proxy Process: DISABLED (no MITM traffic modification)`,
          `Process CLOUD_CODE_URL: ${diag.routing.processCloudCodeUrl || "(unset)"}`,
          `User HKCU CLOUD_CODE_URL: ${diag.routing.userCloudCodeUrl || "(unset)"}`,
          warning,
        ];
        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: { officialSafeMode: true, diagnostics: diag },
        };
      }
      if (action === "start") {
        const res = await ensureProxyRunning({ autoStart: true });
        const diag = await getRoutingDiagnostics();
        return {
          content: [{ type: "text", text: JSON.stringify({ proxy: res, routing: diag.routing }, null, 2) }],
          structuredContent: { proxy: res, diagnostics: diag },
        };
      }
      if (action === "restart") {
        const res = await restartManagedProxy();
        const diag = await getRoutingDiagnostics();
        return {
          content: [{ type: "text", text: JSON.stringify({ proxy: res, routing: diag.routing }, null, 2) }],
          structuredContent: { proxy: res, diagnostics: diag },
        };
      }
      if (action === "doctor" || action === "status") {
        if (action === "status") await ensureProxyRunning({ autoStart: true });
        const diag = await getRoutingDiagnostics();
        const { client, reachable } = await getClient({ autoStart: false });
        const serverDiag = reachable && client ? await client.getDiagnostics().catch(() => null) : null;
        const lines = [
          `Node: ${diag.nodeVersion} (${diag.nodeSupported ? "OK" : "needs >=22"})`,
          `billion-context: v${diag.biliVersion || "unknown"}`,
          `Proxy: ${diag.proxy.reachable ? `RUNNING at ${diag.proxy.origin} (${diag.proxy.source})` : "OFFLINE"}`,
          `v1internal Bridge: ${diag.bridge?.reachable ? `RUNNING at ${diag.bridge.origin} (repaired=${diag.bridge.stats?.repairedSideCalls ?? 0})` : "OFFLINE (needed for preflight/side-calls)"}`,
          `1M Model Windows: ${diag.modelWindowsConfigured ? "CONFIGURED (1,048,576)" : "MISSING (run antigravity-models sync)"}`,
          `Routing Active: ${diag.routing.wireRoutingActive ? "YES" : diag.routing.pendingRestart ? "PENDING RESTART" : "NO"}`,
          ...(diag.routing.legacyDirectV1Internal ? ["WARNING: CLOUD_CODE_URL points directly to daily-cloudcode-pa without v1internal bridge — preflight compression may fail with 400!"] : []),
          `Process CLOUD_CODE_URL: ${diag.routing.processCloudCodeUrl || "(unset)"}`,
          `User HKCU CLOUD_CODE_URL: ${diag.routing.userCloudCodeUrl || "(unset)"}`,
          `Antigravity.exe: ${diag.binaries.desktopPath || "(not found)"}`,
          `agy CLI: ${diag.binaries.cliPath || "(not found)"}`,
          "",
          "Setup Commands:",
          `  One-shot Desktop: ${diag.commands.launchDesktopOnce}`,
          `  Restart Desktop with proxy: ${diag.commands.launchDesktopRestart}`,
          `  Enable persistent routing: ${diag.commands.enablePersistent}`,
          `  Disable persistent routing: ${diag.commands.disablePersistent}`,
        ];
        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: { diagnostics: diag, serverDiagnostics: serverDiag },
        };
      }
      if (action === "get_config") {
        const { client, reachable, error } = await getClient({ autoStart: true });
        if (!reachable || !client) {
          return { content: [{ type: "text", text: `Proxy unreachable: ${error}` }], isError: true };
        }
        const cfg = await client.getConfig();
        return {
          content: [{ type: "text", text: JSON.stringify(cfg, null, 2) }],
          structuredContent: cfg,
        };
      }
      if (action === "set_config") {
        if (!args.configPatch || typeof args.configPatch !== "object" || Array.isArray(args.configPatch)) {
          return {
            content: [{ type: "text", text: "configPatch must be a JSON object (e.g. { compress: { nudgeGrowthTokens: 50000 } })." }],
            isError: true,
          };
        }
        const { client, reachable, error } = await getClient({ autoStart: true });
        if (!reachable || !client) {
          return { content: [{ type: "text", text: `Proxy unreachable: ${error}` }], isError: true };
        }
        const result = await client.updateConfig(args.configPatch);
        const cfg = await client.getConfig();
        return {
          content: [{ type: "text", text: `Configuration updated and reloaded.\n${JSON.stringify(result, null, 2)}` }],
          structuredContent: { result, config: cfg },
        };
      }
      return { content: [{ type: "text", text: `Unknown action: ${action}` }], isError: true };
    }

    // --- App-only handlers ---
    case "app_fetch_dashboard": {
      const payload = await buildDashboardPayload(args);
      return {
        content: [{ type: "text", text: "Dashboard state loaded." }],
        structuredContent: payload,
      };
    }

    case "app_fetch_session": {
      const { client, origin, reachable, error } = await getClient({ autoStart: true });
      if (!reachable || !client) {
        return { content: [{ type: "text", text: `Proxy unreachable: ${error}` }], isError: true };
      }
      const sid = String(args.sessionId || "").trim();
      const [detailRaw, treeRes, cacheRes] = await Promise.all([
        client.getSessionDetail(sid).catch(() => null),
        client.getSessionTree(sid).catch(() => null),
        client.getCacheReport(sid).catch(() => null),
      ]);
      const data = {
        sessionId: sid,
        webUiUrl: `${origin}/__bili/#/session/${encodeURIComponent(sid)}`,
        sessionDetail: compactSessionDetail(detailRaw),
        sessionTree: treeRes,
        cacheReport: cacheRes?.reports?.[0]?.report || null,
      };
      return {
        content: [{ type: "text", text: `Loaded session ${sid}` }],
        structuredContent: data,
      };
    }

    case "app_fetch_block": {
      const { client, reachable, error } = await getClient({ autoStart: true });
      if (!reachable || !client) {
        return { content: [{ type: "text", text: `Proxy unreachable: ${error}` }], isError: true };
      }
      const sid = String(args.sessionId || "").trim();
      if (args.ref) {
        const msg = await client.getMessage(sid, args.ref);
        return { content: [{ type: "text", text: msg.text || "" }], structuredContent: msg };
      }
      const blk = await client.getBlockContent(sid, args.blockId, args.view || "full");
      return { content: [{ type: "text", text: blk.text || "" }], structuredContent: blk };
    }

    case "app_fetch_logs": {
      const { client, origin, reachable } = await getClient({ autoStart: false });
      const linesCount = Math.min(Math.max(Number(args.lines) || 150, 20), 600);
      if (reachable && client) {
        try {
          const logs = await client.getLogs({ lines: linesCount, q: args.q || undefined });
          return {
            content: [{ type: "text", text: `Fetched ${logs.shown ?? 0} log lines` }],
            structuredContent: {
              source: "proxy",
              origin,
              path: logs.path,
              total: logs.total,
              shown: logs.shown,
              lines: logs.lines || [],
              managedLogTail: readTailFallbackLog(getManagedLogPath(), 40),
            },
          };
        } catch {}
      }
      const managedPath = getManagedLogPath();
      const tail = readTailFallbackLog(managedPath, linesCount);
      return {
        content: [{ type: "text", text: `Fetched ${tail.length} local log lines` }],
        structuredContent: {
          source: "managed-log",
          path: managedPath,
          lines: tail,
        },
      };
    }

    case "app_save_config": {
      const { client, reachable, error } = await getClient({ autoStart: true });
      if (!reachable || !client) {
        return { content: [{ type: "text", text: `Proxy unreachable: ${error}` }], isError: true };
      }
      const res = await client.updateConfig(args.patch);
      const cfg = await client.getConfig();
      return {
        content: [{ type: "text", text: "Config saved and reloaded." }],
        structuredContent: { ok: true, result: res, config: cfg },
      };
    }

    case "app_proxy_action": {
      const action = String(args.action || "doctor");
      let actionResult = null;
      if (action === "start") actionResult = await ensureProxyRunning({ autoStart: true });
      else if (action === "restart") actionResult = await restartManagedProxy();
      const payload = await buildDashboardPayload({ tab: "setup" });
      return {
        content: [{ type: "text", text: `Executed ${action}` }],
        structuredContent: { actionResult, ...payload },
      };
    }

    case "app_prepare_compress": {
      const mode = args.mode === "extreme" ? "extreme" : "normal";
      const reqLang = args.lang === "en" ? "en" : "zh";
      const activeState = readActiveSession();
      const pluginDataDir = getPluginDataDir();
      const brainRoot = resolveAntigravityBrainRoot(pluginDataDir);
      const recentConversations = discoverRecentBrainSessions({ pluginDataDir, limit: 6 });
      const explicitCid =
        typeof args.conversationId === "string" && args.conversationId.trim() ? args.conversationId.trim() : null;
      const hookInfo = pickTranscriptForConversation(activeState, explicitCid, brainRoot, recentConversations, pluginDataDir);
      const cid = explicitCid || hookInfo?.conversationId || null;

      if (SAFE_OFFICIAL_MODE) {
        const prompt =
          mode === "extreme"
            ? reqLang === "en"
              ? "/compact Perform extreme compression: aggressively condense earlier conversation history, preserving strictly the core task goal, essential file paths/symbols, verified outcomes, and remaining next steps while omitting intermediate exploration details."
              : "/compact 请进行极致压缩：最大限度精简早期历史上下文，仅保留当前核心目标、关键文件路径/符号、已验证结论与待办下一步，省略所有中间探索与过程细节。"
            : reqLang === "en"
              ? "/compact Summarize earlier completed turns while retaining full technical details, file paths, key decisions, code changes, and active task context."
              : "/compact 请进行常规压缩：汇总早期已完成轮次，保留完整技术细节、文件路径、关键决策、代码修改与当前活跃任务上下文。";
        return {
          content: [{ type: "text", text: prompt }],
          structuredContent: {
            ok: true,
            mode,
            officialSafeMode: true,
            wireMode: false,
            action: "copy-compact",
            prompt,
            conversationId: cid,
          },
        };
      }

      const diagnostics = await getRoutingDiagnostics();
      const { client, reachable } = await getClient({ autoStart: false });
      const resolved =
        reachable && client
          ? await client.resolveBiliSession(cid, { allowFallbackLatest: false }).catch(() => null)
          : null;
      const wireMode = Boolean(diagnostics.routing?.wireRoutingActive || resolved?.matchedExact);

      let rangeHint = "";
      const panelText = resolved?.pluginStatus?.panel;
      if (typeof panelText === "string" && panelText.includes("Compressible ranges")) {
        const match = /Compressible ranges[^\n]*(?:\n[^\n]+)*/i.exec(panelText);
        if (match) {
          rangeHint = match[0].split("\n").slice(0, 4).join(" | ").trim();
        }
      }

      let prompt;
      if (wireMode) {
        if (mode === "extreme") {
          prompt =
            reqLang === "en"
              ? `[Billion Context: Extreme Compression]\nPlease run extreme lossless context compression on this conversation right now:\n1. Call the wire-injected \`acp_status\` tool if compressible ranges are not already shown${rangeHint ? ` (observed hint: ${rangeHint})` : ""}.\n2. Call the wire-injected \`compress\` tool aggressively across ALL eligible completed ranges (including consolidating older blocks when permitted, leaving only the minimal active working tail).\n3. Write ultra-dense summaries retaining strictly the core task goal, essential file paths/symbols, verified conclusions, and pending next steps.\n4. Reply concisely with the blocks created and estimated tokens saved.`
              : `[Billion Context: 极致压缩]\n请立即对当前会话执行【极致上下文压缩】：\n1. 如尚未看到可压缩区间，先调用线流注入的 \`acp_status\` 工具确认${rangeHint ? `（当前参考区间：${rangeHint}）` : ""}。\n2. 积极调用线流注入的 \`compress\` 工具折叠所有符合条件的已完成区间（如支持多层合并则一并折叠较早区块，仅保留最小必要活跃尾部）。\n3. 摘要采用极简高密度写法，只保留当前核心目标、关键文件路径/符号名、已验证结论和待办下一步，省略所有中间探索与冗余过程细节。\n4. 完成后简明汇报生成的压缩块数与节省的 Token 数量。`;
        } else {
          prompt =
            reqLang === "en"
              ? `[Billion Context: Normal Compression]\nPlease run normal lossless context compression on this conversation right now:\n1. Call the wire-injected \`acp_status\` tool if compressible ranges are not already shown${rangeHint ? ` (observed hint: ${rangeHint})` : ""}.\n2. Call the wire-injected \`compress\` tool on completed earlier ranges while keeping the recent active working turns untouched.\n3. Retain detailed technical context, file paths, key decisions, commands, errors/fixes, and code changes in the folded summary.\n4. Reply concisely with the blocks created and estimated tokens saved.`
              : `[Billion Context: 普通压缩]\n请立即对当前会话执行【普通上下文压缩】：\n1. 如尚未看到可压缩区间，先调用线流注入的 \`acp_status\` 工具确认${rangeHint ? `（当前参考区间：${rangeHint}）` : ""}。\n2. 调用线流注入的 \`compress\` 工具折叠早期已完成的历史轮次，保持近期活跃工作上下文完整不折叠。\n3. 摘要需保留完整技术细节、文件路径、关键决策、已运行命令、报错修复记录及代码改动要点。\n4. 完成后简明汇报生成的压缩块数与节省的 Token 数量。`;
        }
      } else {
        if (mode === "extreme") {
          prompt =
            reqLang === "en"
              ? "/compact Perform extreme compression: aggressively condense earlier conversation history, preserving strictly the core task goal, essential file paths/symbols, verified outcomes, and remaining next steps while omitting intermediate exploration details."
              : "/compact 请进行极致压缩：最大限度精简早期历史上下文，仅保留当前核心目标、关键文件路径/符号、已验证结论与待办下一步，省略所有中间探索与过程细节。";
        } else {
          prompt =
            reqLang === "en"
              ? "/compact Summarize earlier completed turns while retaining full technical details, file paths, key decisions, code changes, and active task context."
              : "/compact 请进行常规压缩：汇总早期已完成轮次，保留完整技术细节、文件路径、关键决策、代码修改与当前活跃任务上下文。";
        }
      }

      return {
        content: [{ type: "text", text: prompt }],
        structuredContent: {
          ok: true,
          mode,
          wireMode,
          prompt,
          conversationId: cid,
        },
      };
    }

    case "app_prepare_handoff": {
      const mode = args.mode === "extreme" ? "extreme" : "normal";
      const reqLang = args.lang === "en" ? "en" : "zh";
      const activeState = readActiveSession();
      const pluginDataDir = getPluginDataDir();
      const brainRoot = resolveAntigravityBrainRoot(pluginDataDir);
      const recentConversations = discoverRecentBrainSessions({ pluginDataDir, limit: 6 });
      const explicitCid =
        typeof args.conversationId === "string" && args.conversationId.trim() ? args.conversationId.trim() : null;
      const hookInfo = pickTranscriptForConversation(activeState, explicitCid, brainRoot, recentConversations, pluginDataDir);
      const cid = explicitCid || hookInfo?.conversationId || null;
      const res = buildTranscriptHandoff(hookInfo?.transcriptPath, {
        mode,
        lang: reqLang,
        conversationId: cid,
      });
      if (!res.ok) {
        return {
          content: [{ type: "text", text: `Handoff failed: ${res.error || "no active transcript found"}` }],
          isError: true,
          structuredContent: res,
        };
      }
      return {
        content: [{ type: "text", text: res.prompt }],
        structuredContent: res,
      };
    }

    default:
      throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
  }
}

const server = new Server(SERVER_INFO, {
  capabilities: {
    tools: {},
    resources: {},
  },
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  try {
    return await handleToolCall(name, args || {});
  } catch (err) {
    if (err instanceof McpError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[billion-context-mcp] tool ${name} failed: ${message}\n`);
    return {
      content: [{ type: "text", text: `Error executing ${name}: ${message}` }],
      isError: true,
    };
  }
});

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: "Billion Context Dashboard",
      description:
        "Interactive context-compression dashboard for Antigravity (side pane and global sidebar view).",
      mimeType: "text/html;profile=mcp-app",
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new McpError(ErrorCode.InvalidParams, `Unknown resource URI: ${request.params.uri}`);
  }
  const html = readDashboardHtml();
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: "text/html;profile=mcp-app",
        text: html,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

let shuttingDown = false;
let watchdogTimer = null;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (watchdogTimer) clearInterval(watchdogTimer);
  if (!SAFE_OFFICIAL_MODE) {
    await stopManagedProxy().catch(() => {});
  }
  process.exit(0);
}

if (!SAFE_OFFICIAL_MODE) {
  // 30s health watchdog: keep managed/discovered proxy healthy only when legacy proxy mode is explicitly opted in
  watchdogTimer = setInterval(() => {
    if (shuttingDown) return;
    ensureProxyRunning({ autoStart: true }).catch((err) => {
      process.stderr.write(`[billion-context-mcp] watchdog error: ${String(err)}\n`);
    });
  }, 30_000);
  watchdogTimer.unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("end", shutdown);
process.stdin.on("close", shutdown);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  if (!SAFE_OFFICIAL_MODE) {
    ensureProxyRunning({ autoStart: true }).catch((err) => {
      process.stderr.write(`[billion-context-mcp] initial proxy ensure error: ${String(err)}\n`);
    });
  }
}

main().catch((err) => {
  process.stderr.write(`[billion-context-mcp] fatal: ${String(err)}\n`);
  process.exit(1);
});
