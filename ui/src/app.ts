import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

type TabId = "session" | "overview" | "sessions" | "cache" | "config" | "setup";
type Lang = "zh" | "en";

interface DashboardState {
  officialSafeMode?: boolean;
  initialTab?: TabId;
  proxyReachable?: boolean;
  proxyOrigin?: string | null;
  proxyError?: string;
  webUiUrl?: string;
  conversationId?: string | null;
  matchedExact?: boolean;
  selectedSessionId?: string | null;
  diagnostics?: any;
  localTranscript?: any;
  activeContext?: any;
  recentConversations?: any[];
  overview?: any;
  sessions?: any[];
  pluginStatus?: any;
  sessionDetail?: any;
  sessionTree?: { blocks?: any[] } | null;
  cacheReport?: string | null;
  config?: any;
}

const I18N: Record<Lang, Record<string, string>> = {
  zh: {
    title: "Billion Context",
    officialSafe: "官方直连 · 零代理",
    activeRoute: "线流压缩已激活",
    standbyRoute: "待机 · 未经代理",
    pendingRestart: "已配用户变量 · 待重启 Antigravity",
    proxyOffline: "代理离线",
    refresh: "刷新",
    openWeb: "网页控制台",
    askAcp: "在对话汇报 /acp",
    tabSession: "当前会话",
    tabOverview: "总览",
    tabSessions: "会话列表",
    tabLocalSessions: "本地会话",
    tabCache: "缓存账本",
    tabConfig: "压缩配置",
    tabSetup: "日志与接入",
    tabSafeStatus: "安全状态",
    ctxTitle: "会话上下文占用",
    ctxRemaining: "剩余",
    ctxCached: "缓存",
    ctxUncached: "新增",
    ctxApiLimit: "模型硬上限",
    ctxCompactions: "已压缩",
    ctxSourceTranscript: "官方 Transcript 实测",
    ctxSourceWire: "线流代理实测",
    ctxSourceEstimate: "本地字符估算",
    ctxSessionAvg: "会话均",
    ctxTokens: "上下文大小",
    cacheHit: "前缀缓存命中率",
    blocks: "压缩块数",
    compactionsKpi: "请求数 / 压缩",
    remainingKpi: "剩余可用窗口",
    saved: "累计省下",
    requests: "请求数",
    breakdown: "上下文构成",
    blockTree: "分层压缩树 (点击展开摘要)",
    noBlocks: "当前会话尚无压缩块（增长达到 nudge 阈值后由模型自动触发 compress）。",
    selectBlockHint: "点击上方任意压缩块以查看摘要内容或原始消息索引。",
    standbyBanner: "当前 Antigravity 进程尚未通过 CLOUD_CODE_URL 经由本地代理，当前显示本地 transcript 估算或最近一次代理会话。",
    pendingBanner: "已写入用户级 CLOUD_CODE_URL，请完全退出并重启 Antigravity 一次使线流无损压缩生效。",
    goSetup: "查看接入指引",
    localEstimateTitle: "本地 Transcript 估算",
    searchPlaceholder: "过滤会话 ID / 标题 / 模型...",
    noSessions: "暂无代理会话记录。",
    cacheEmpty: "当前会话暂无缓存台账数据。",
    copy: "复制",
    copied: "已复制",
    saveConfig: "保存并热重载",
    saving: "保存中...",
    savedOk: "已保存并热重载",
    startProxy: "启动代理",
    restartProxy: "重启代理",
    logsTitle: "实时代理日志",
    filterLogs: "过滤关键字 (如 compress, acp-usage, warn)...",
    doctorTitle: "Antigravity 路由诊断",
    setupCmds: "Windows 快速启用命令",
    cmdOnce: "单次启动桌面端（不改系统环境变量）",
    cmdRestart: "重启 Antigravity 并接入代理",
    cmdEnable: "开启持久化路由（随用户登录自启）",
    cmdDisable: "一键回滚关闭持久化路由",
    loading: "正在读取官方会话遥测...",
    footerPrefix: "遥测与界面开源自",
    dockTitle: "上下文压缩与接力",
    dockModeWire: "线流压缩模式",
    dockModeOfficial: "官方合规模式",
    dockModeCompact: "原生 /compact 回退",
    dockRowCompact: "同会话压缩（复制到输入框按回车生效）",
    dockRowHandoff: "新会话轻装接力（官方跨会话创建，零代理风险）",
    normalCompress: "普通压缩",
    normalCompactBtn: "普通压缩 (/compact)",
    normalCompressDesc: "保留技术细节与文件上下文",
    extremeCompress: "极致压缩",
    extremeCompactBtn: "极致压缩 (/compact)",
    extremeCompressDesc: "高密度精简 · 仅留目标与结论",
    normalHandoffBtn: "普通交接 · 开新会话",
    normalHandoffDesc: "提炼完整细节并在新会话继续",
    extremeHandoffBtn: "极致交接 · 开新会话",
    extremeHandoffDesc: "极简核心目标与关键路径",
    compressSending: "正在处理...",
    handoffSending: "正在创建新会话...",
    copySuccess: "已复制指令！请在聊天输入框按 Ctrl+V 并回车执行官方压缩。",
    copyManual: "受浏览器沙箱限制，请按 Ctrl+C 复制下方指令，再到聊天框粘贴回车。",
    handoffCreated: "已创建精简新会话",
    handoffTokens: "交接约",
    sentNormal: "已向当前对话发送「普通压缩」指令",
    sentExtreme: "已向当前对话发送「极致压缩」指令",
    safeStatusTitle: "官方直连安全诊断",
    safeComplianceNote: "当前处于纯官方零代理模式：不启动代理进程，不修改上游流量，完全使用官方 Antigravity 接口与 transcript.jsonl。",
    safeMethodsTitle: "两种 100% 合规的降占用方式",
    safeMethod1: "1. 同会话压缩：点击下方「普通压缩 / 极致压缩 (/compact)」，将指令粘贴到聊天输入框按回车触发官方原生压缩。",
    safeMethod2: "2. 新会话轻装接力：点击下方「开新会话」按钮，从官方 transcript.jsonl 自动提炼精简上下文并开启全新官方会话。",
    noLocalSessions: "暂无本地 Antigravity 会话记录。",
  },
  en: {
    title: "Billion Context",
    officialSafe: "Official Direct · Zero Proxy",
    activeRoute: "Wire Compression Active",
    standbyRoute: "Standby · Direct Upstream",
    pendingRestart: "User Env Set · Restart Antigravity",
    proxyOffline: "Proxy Offline",
    refresh: "Refresh",
    openWeb: "Web UI",
    askAcp: "Report /acp in Chat",
    tabSession: "Session",
    tabOverview: "Overview",
    tabSessions: "Sessions",
    tabLocalSessions: "Conversations",
    tabCache: "Cache Ledger",
    tabConfig: "Config",
    tabSetup: "Logs & Setup",
    tabSafeStatus: "Status",
    ctxTitle: "Session Context Occupancy",
    ctxRemaining: "Remaining",
    ctxCached: "Cached",
    ctxUncached: "Uncached",
    ctxApiLimit: "Model Hard Limit",
    ctxCompactions: "Compacted",
    ctxSourceTranscript: "Official Transcript API",
    ctxSourceWire: "Wire Proxy Telemetry",
    ctxSourceEstimate: "Char Estimate",
    ctxSessionAvg: "session avg",
    ctxTokens: "Context Size",
    cacheHit: "Cache Hit Rate",
    blocks: "Compressed Blocks",
    compactionsKpi: "Requests / Compactions",
    remainingKpi: "Remaining Window",
    saved: "Tokens Saved",
    requests: "Requests",
    breakdown: "Context Breakdown",
    blockTree: "Compression Block Tree (click to inspect)",
    noBlocks: "No compressed blocks in this session yet (model triggers compress automatically as context grows).",
    selectBlockHint: "Click any block above to inspect its folded summary or archived messages.",
    standbyBanner: "Current Antigravity process is not routed via CLOUD_CODE_URL yet; showing local transcript estimate or latest proxied session.",
    pendingBanner: "User CLOUD_CODE_URL is configured. Fully quit and restart Antigravity once to activate live wire compression.",
    goSetup: "Setup Guide",
    localEstimateTitle: "Local Transcript Estimate",
    searchPlaceholder: "Filter by session ID, title, or model...",
    noSessions: "No proxied sessions recorded yet.",
    cacheEmpty: "No cache ledger available for this session yet.",
    copy: "Copy",
    copied: "Copied",
    saveConfig: "Save & Reload",
    saving: "Saving...",
    savedOk: "Saved & reloaded",
    startProxy: "Start Proxy",
    restartProxy: "Restart Proxy",
    logsTitle: "Live Proxy Logs",
    filterLogs: "Filter logs (e.g. compress, acp-usage, warn)...",
    doctorTitle: "Antigravity Routing Diagnostics",
    setupCmds: "Windows Quick Routing Commands",
    cmdOnce: "One-shot Desktop launch (no persistent env change)",
    cmdRestart: "Restart Antigravity through proxy",
    cmdEnable: "Enable persistent routing (auto-start on logon)",
    cmdDisable: "Disable & roll back persistent routing",
    loading: "Loading official session telemetry...",
    footerPrefix: "Powered by",
    dockTitle: "Context Compression & Handoff",
    dockModeWire: "Wire Mode",
    dockModeOfficial: "Official Safe Mode",
    dockModeCompact: "Native /compact Fallback",
    dockRowCompact: "Compact in-session (paste into chat & press Enter)",
    dockRowHandoff: "Fresh session handoff (official new conversation)",
    normalCompress: "Normal Compress",
    normalCompactBtn: "Normal (/compact)",
    normalCompressDesc: "Retain technical details & files",
    extremeCompress: "Extreme Compress",
    extremeCompactBtn: "Extreme (/compact)",
    extremeCompressDesc: "Minimal · goals & conclusions",
    normalHandoffBtn: "Normal · New Session",
    normalHandoffDesc: "Full technical handoff prompt",
    extremeHandoffBtn: "Extreme · New Session",
    extremeHandoffDesc: "Ultra-lean goals & key files",
    compressSending: "Working...",
    handoffSending: "Creating session...",
    copySuccess: "Copied! Paste (Ctrl+V) in the chat box and press Enter.",
    copyManual: "Clipboard restricted — press Ctrl+C on the box below, then paste into chat.",
    handoffCreated: "Started fresh official session",
    handoffTokens: "handoff ~",
    sentNormal: "Sent Normal Compress instruction to chat",
    sentExtreme: "Sent Extreme Compress instruction to chat",
    safeStatusTitle: "Official Safe Mode Diagnostics",
    safeComplianceNote: "Running in pure official zero-proxy mode: no proxy process is started and no upstream traffic is intercepted.",
    safeMethodsTitle: "Compliant Context Reduction Methods",
    safeMethod1: "1. In-session /compact: Click Normal/Extreme (/compact) below, paste into the composer, and press Enter for native compaction.",
    safeMethod2: "2. Fresh session handoff: Click New Session below to distill official transcript.jsonl into a clean official continuation chat.",
    noLocalSessions: "No local Antigravity conversations found.",
  },
};

function fmtNum(n: unknown): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

function esc(str: unknown): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const app = new App({ name: "Billion Context", version: "1.0.0" });

let lang: Lang = "zh";
let activeTab: TabId = "session";
let state: DashboardState = {};
let loading = true;
let statusMessage = "";
let sessionFilter = "";
let logFilter = "";
let logsState: { lines: string[]; path?: string; source?: string } | null = null;
let selectedBlockId: string | null = null;
let selectedBlockContent: { text?: string; loading?: boolean; error?: string; view?: string } | null = null;
let configFeedback = "";
let copiedKey = "";
let compressBusy: "" | "normal" | "extreme" = "";
let handoffBusy: "" | "normal" | "extreme" = "";
let compressFeedback = "";
let dockFeedbackTone: "ok" | "warn" | "err" = "ok";
let preparedCompactText = "";
let preparedCompactMode: "" | "normal" | "extreme" = "";
let pendingSelectCompactInput = false;
let selectedConversationId: string | null = null;
let silentRefreshing = false;

const VALID_TABS: readonly TabId[] = ["session", "overview", "sessions", "cache", "config", "setup"];

function normalizeTab(tab?: unknown): TabId {
  if (tab === "logs") return "setup";
  if (typeof tab === "string" && (VALID_TABS as readonly string[]).includes(tab)) {
    return tab as TabId;
  }
  return "session";
}

function t(key: string): string {
  return I18N[lang][key] || I18N.en[key] || key;
}

function applyThemeFromHost(ctx: any) {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (typeof ctx?.locale === "string" && ctx.locale.toLowerCase().startsWith("en")) {
    lang = "en";
  }
}

function routingStatusInfo(): { cls: string; label: string } {
  if (state.officialSafeMode !== false) {
    return { cls: "bc-pill--ok", label: t("officialSafe") };
  }
  if (!state.proxyReachable) return { cls: "bc-pill--danger", label: t("proxyOffline") };
  if (state.diagnostics?.routing?.wireRoutingActive || state.matchedExact) {
    return { cls: "bc-pill--ok", label: t("activeRoute") };
  }
  if (state.diagnostics?.routing?.pendingRestart) {
    return { cls: "bc-pill--warn", label: t("pendingRestart") };
  }
  return { cls: "bc-pill--warn", label: t("standbyRoute") };
}

async function copyToClipboardRobust(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to execCommand fallback
    }
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return Boolean(ok);
  } catch {
    return false;
  }
}

async function copyText(text: string, key: string) {
  const ok = await copyToClipboardRobust(text);
  if (ok) {
    copiedKey = key;
    render();
    setTimeout(() => {
      if (copiedKey === key) {
        copiedKey = "";
        render();
      }
    }, 1500);
  }
}

async function refreshDashboard(opts: { sessionId?: string; conversationId?: string; tab?: TabId; silent?: boolean } = {}) {
  if (opts.silent) {
    if (loading || silentRefreshing) return;
    silentRefreshing = true;
  } else {
    loading = true;
    statusMessage = "";
    render();
  }
  const targetCid = opts.conversationId !== undefined ? opts.conversationId : selectedConversationId || undefined;
  try {
    const res = await app.callServerTool({
      name: "app_fetch_dashboard",
      arguments: {
        ...(opts.tab ? { tab: opts.tab } : {}),
        ...(opts.sessionId ? { sessionId: opts.sessionId } : {}),
        ...(targetCid && !opts.sessionId ? { conversationId: targetCid } : {}),
      },
    });
    if (res?.structuredContent) {
      state = { ...(res.structuredContent as DashboardState) };
      const resolved = opts.tab ? normalizeTab(opts.tab) : state.initialTab ? normalizeTab(state.initialTab) : activeTab;
      activeTab = resolved;
      if (activeTab === "setup" && !logsState) void fetchLogs();
    }
  } catch (err) {
    if (!opts.silent) {
      statusMessage = err instanceof Error ? err.message : String(err);
    }
  } finally {
    if (opts.silent) {
      silentRefreshing = false;
    } else {
      loading = false;
    }
    render();
  }
}

async function selectSession(sid: string) {
  selectedBlockId = null;
  selectedBlockContent = null;
  selectedConversationId = null;
  await refreshDashboard({ sessionId: sid, tab: "session" });
}

async function inspectBlock(blockId: string, view: "one" | "full" = "full") {
  if (!state.selectedSessionId) return;
  selectedBlockId = blockId;
  selectedBlockContent = { loading: true, view };
  render();
  try {
    const res = await app.callServerTool({
      name: "app_fetch_block",
      arguments: { sessionId: state.selectedSessionId, blockId, view },
    });
    const sc = res?.structuredContent as any;
    selectedBlockContent = sc?.ok
      ? { text: sc.text, view }
      : { error: sc?.reason || "No snapshot available", view };
  } catch (err) {
    selectedBlockContent = { error: err instanceof Error ? err.message : String(err), view };
  }
  render();
}

async function fetchLogs() {
  try {
    const res = await app.callServerTool({
      name: "app_fetch_logs",
      arguments: { lines: 180, ...(logFilter ? { q: logFilter } : {}) },
    });
    logsState = (res?.structuredContent as any) || null;
  } catch (err) {
    logsState = { lines: [`Log fetch error: ${err instanceof Error ? err.message : String(err)}`] };
  }
  render();
}

async function runProxyAction(action: "start" | "restart" | "doctor") {
  loading = true;
  render();
  try {
    const res = await app.callServerTool({
      name: "app_proxy_action",
      arguments: { action },
    });
    if (res?.structuredContent) {
      state = { ...state, ...(res.structuredContent as DashboardState) };
    }
  } catch (err) {
    statusMessage = err instanceof Error ? err.message : String(err);
  } finally {
    loading = false;
    render();
  }
}

async function triggerCompress(mode: "normal" | "extreme") {
  if (compressBusy || handoffBusy) return;
  compressBusy = mode;
  compressFeedback = t("compressSending");
  dockFeedbackTone = "ok";
  render();
  try {
    let prompt = "";
    let action = state.officialSafeMode !== false ? "copy-compact" : "send-wire";
    try {
      const prep = await app.callServerTool({
        name: "app_prepare_compress",
        arguments: {
          mode,
          lang,
          ...(selectedConversationId || state.conversationId
            ? { conversationId: selectedConversationId || state.conversationId }
            : {}),
        },
      });
      const sc = prep?.structuredContent as any;
      if (typeof sc?.prompt === "string" && sc.prompt.trim()) {
        prompt = sc.prompt;
      }
      if (typeof sc?.action === "string") {
        action = sc.action;
      }
    } catch {
      // fallback below if server call fails
    }

    if (!prompt) {
      const routed = state.officialSafeMode === false && Boolean(state.diagnostics?.routing?.wireRoutingActive || state.matchedExact);
      if (routed) {
        prompt =
          mode === "extreme"
            ? "[Billion Context: 极致压缩] 请立即调用 `acp_status` 与 `compress` 工具对所有符合条件的已完成区间进行高压缩比折叠，仅保留核心目标、关键文件路径/符号、已验证结论与下一步。"
            : "[Billion Context: 普通压缩] 请立即调用 `acp_status` 与 `compress` 工具常规折叠早期已完成轮次，保持近期活跃工作上下文完整，并保留详细技术细节与文件路径。";
      } else {
        prompt =
          mode === "extreme"
            ? "/compact 请进行极致压缩：最大限度精简历史上下文，仅保留核心目标、关键文件路径/符号、已验证结论和待办下一步。"
            : "/compact 请进行常规压缩：汇总早期已完成轮次，保留完整技术细节、文件路径、关键决策和当前活跃上下文。";
      }
    }

    if (action === "copy-compact" || state.officialSafeMode !== false) {
      preparedCompactText = prompt;
      preparedCompactMode = mode;
      const copied = await copyToClipboardRobust(prompt);
      if (copied) {
        compressFeedback = t("copySuccess");
        dockFeedbackTone = "ok";
      } else {
        pendingSelectCompactInput = true;
        compressFeedback = t("copyManual");
        dockFeedbackTone = "warn";
      }
    } else {
      await app.sendMessage({
        role: "user",
        content: [{ type: "text", text: prompt }],
      });
      compressFeedback = mode === "extreme" ? t("sentExtreme") : t("sentNormal");
      dockFeedbackTone = "ok";
      setTimeout(() => {
        if (compressFeedback === t("sentExtreme") || compressFeedback === t("sentNormal")) {
          compressFeedback = "";
          render();
        }
      }, 4000);
    }
  } catch (err) {
    compressFeedback = err instanceof Error ? err.message : String(err);
    dockFeedbackTone = "err";
  } finally {
    compressBusy = "";
    render();
  }
}

async function triggerHandoff(mode: "normal" | "extreme") {
  if (compressBusy || handoffBusy) return;
  handoffBusy = mode;
  compressFeedback = t("handoffSending");
  dockFeedbackTone = "ok";
  render();
  try {
    const res = await app.callServerTool({
      name: "app_prepare_handoff",
      arguments: {
        mode,
        lang,
        ...(selectedConversationId || state.conversationId
          ? { conversationId: selectedConversationId || state.conversationId }
          : {}),
      },
    });
    const sc = res?.structuredContent as any;
    if (!sc?.ok || typeof sc?.prompt !== "string" || !sc.prompt.trim()) {
      throw new Error(sc?.error || "Handoff prompt unavailable");
    }
    const sendRes: any = await app.sendMessage({
      role: "user",
      content: [{ type: "text", text: sc.prompt }],
      _meta: { "com.google.antigravity/message": { target: "new" } },
    } as any);
    const newCid = sendRes?._meta?.["com.google.antigravity/message"]?.conversationId;
    const tokNote = typeof sc.estimatedPromptTokens === "number" ? ` (${t("handoffTokens")} ${fmtNum(sc.estimatedPromptTokens)} tok)` : "";
    const idNote = typeof newCid === "string" && newCid ? ` [${newCid.slice(0, 8)}]` : "";
    compressFeedback = `${t("handoffCreated")}${idNote}${tokNote}`;
    dockFeedbackTone = "ok";
  } catch (err) {
    compressFeedback = err instanceof Error ? err.message : String(err);
    dockFeedbackTone = "err";
  } finally {
    handoffBusy = "";
    render();
  }
}

function renderCompressDock(): string {
  const caps = app.getHostCapabilities() as Record<string, unknown> | undefined;
  const canSendMessage = Boolean(caps?.message);
  const safeMode = state.officialSafeMode !== false;

  if (!safeMode && !canSendMessage) return "";

  const isBusy = compressBusy !== "" || handoffBusy !== "";
  const wireActive = !safeMode && Boolean(state.diagnostics?.routing?.wireRoutingActive || state.matchedExact);
  const modeLabel = safeMode ? t("dockModeOfficial") : wireActive ? t("dockModeWire") : t("dockModeCompact");
  const feedbackCls =
    dockFeedbackTone === "err"
      ? "bc-dock-feedback bc-dock-feedback--err"
      : dockFeedbackTone === "warn"
        ? "bc-dock-feedback bc-dock-feedback--warn"
        : "bc-dock-feedback";

  if (!safeMode) {
    return `
      <section class="bc-compress-dock" aria-label="${esc(t("dockTitle"))}">
        <div class="bc-dock-head">
          <span class="bc-dock-title">${esc(t("dockTitle"))}</span>
          <span class="bc-mono">${esc(modeLabel)}</span>
        </div>
        <div class="bc-dock-actions">
          <button class="bc-dock-btn bc-dock-btn--normal" data-compress-mode="normal" ${isBusy ? "disabled" : ""}>
            <span class="bc-dock-btn-title">${compressBusy === "normal" ? esc(t("compressSending")) : esc(t("normalCompress"))}</span>
            <span class="bc-dock-btn-sub">${esc(t("normalCompressDesc"))}</span>
          </button>
          <button class="bc-dock-btn bc-dock-btn--extreme" data-compress-mode="extreme" ${isBusy ? "disabled" : ""}>
            <span class="bc-dock-btn-title">${compressBusy === "extreme" ? esc(t("compressSending")) : esc(t("extremeCompress"))}</span>
            <span class="bc-dock-btn-sub">${esc(t("extremeCompressDesc"))}</span>
          </button>
        </div>
        ${compressFeedback ? `<div class="${feedbackCls}">${esc(compressFeedback)}</div>` : ""}
      </section>
    `;
  }

  return `
    <section class="bc-compress-dock" aria-label="${esc(t("dockTitle"))}">
      <div class="bc-dock-head">
        <span class="bc-dock-title">${esc(t("dockTitle"))}</span>
        <span class="bc-mono">${esc(modeLabel)}</span>
      </div>
      <div class="bc-dock-section-label">${esc(t("dockRowCompact"))}</div>
      <div class="bc-dock-actions">
        <button class="bc-dock-btn bc-dock-btn--normal" data-compress-mode="normal" ${isBusy ? "disabled" : ""}>
          <span class="bc-dock-btn-title">${compressBusy === "normal" ? esc(t("compressSending")) : esc(t("normalCompactBtn"))}</span>
          <span class="bc-dock-btn-sub">${esc(t("normalCompressDesc"))}</span>
        </button>
        <button class="bc-dock-btn bc-dock-btn--extreme" data-compress-mode="extreme" ${isBusy ? "disabled" : ""}>
          <span class="bc-dock-btn-title">${compressBusy === "extreme" ? esc(t("compressSending")) : esc(t("extremeCompactBtn"))}</span>
          <span class="bc-dock-btn-sub">${esc(t("extremeCompressDesc"))}</span>
        </button>
      </div>
      ${
        preparedCompactText
          ? `<div class="bc-compact-box">
               <input class="bc-input bc-mono bc-compact-input" id="bc-compact-preview" type="text" readonly value="${esc(preparedCompactText)}" />
               <button class="bc-btn bc-btn--sm" data-action="copy-prepared">${copiedKey === "prepared" ? esc(t("copied")) : esc(t("copy"))}</button>
             </div>`
          : ""
      }
      ${
        canSendMessage
          ? `<div class="bc-dock-section-label">${esc(t("dockRowHandoff"))}</div>
             <div class="bc-dock-actions">
               <button class="bc-dock-btn bc-dock-btn--handoff" data-handoff-mode="normal" ${isBusy ? "disabled" : ""}>
                 <span class="bc-dock-btn-title">${handoffBusy === "normal" ? esc(t("handoffSending")) : esc(t("normalHandoffBtn"))}</span>
                 <span class="bc-dock-btn-sub">${esc(t("normalHandoffDesc"))}</span>
               </button>
               <button class="bc-dock-btn bc-dock-btn--handoff-extreme" data-handoff-mode="extreme" ${isBusy ? "disabled" : ""}>
                 <span class="bc-dock-btn-title">${handoffBusy === "extreme" ? esc(t("handoffSending")) : esc(t("extremeHandoffBtn"))}</span>
                 <span class="bc-dock-btn-sub">${esc(t("extremeHandoffDesc"))}</span>
               </button>
             </div>`
          : ""
      }
      ${compressFeedback ? `<div class="${feedbackCls}">${esc(compressFeedback)}</div>` : ""}
    </section>
  `;
}

function renderSessionTab(): string {
  const safeMode = state.officialSafeMode !== false;
  const detail = state.sessionDetail;
  const lt = state.localTranscript;
  const ac = state.activeContext;
  const routed = !safeMode && Boolean(state.diagnostics?.routing?.wireRoutingActive || state.matchedExact);
  const pendingRestart = !safeMode && state.diagnostics?.routing?.pendingRestart;

  const banner = !safeMode && !routed
    ? `<div class="bc-banner ${pendingRestart ? "bc-banner--info" : ""}">
         <span>${esc(pendingRestart ? t("pendingBanner") : t("standbyBanner"))}</span>
         <button class="bc-btn bc-btn--sm" data-action="goto-setup">${esc(t("goSetup"))}</button>
       </div>`
    : "";

  const ctxTokens = ac?.contextTokens ?? lt?.contextTokens ?? lt?.breakdown?.totalEstimatedTokens ?? null;
  const ctxWin = ac?.contextWindow ?? lt?.contextWindow ?? 0;
  const usedPctNum =
    typeof ac?.usedPct === "number"
      ? ac.usedPct
      : ctxWin > 0 && typeof ctxTokens === "number"
        ? Number(((ctxTokens / ctxWin) * 100).toFixed(1))
        : null;
  const ctxPct = usedPctNum !== null ? `${usedPctNum}%` : "—";
  const pctClass =
    usedPctNum !== null && usedPctNum >= 90
      ? "bc-ctx-pct--danger"
      : usedPctNum !== null && usedPctNum >= 75
        ? "bc-ctx-pct--warn"
        : "";

  const sourceLabel =
    ac?.telemetrySource === "wire-proxy"
      ? t("ctxSourceWire")
      : ac?.telemetrySource === "transcript-api-usage"
        ? t("ctxSourceTranscript")
        : t("ctxSourceEstimate");
  const sourceCls =
    ac?.telemetrySource === "wire-proxy" || ac?.telemetrySource === "transcript-api-usage"
      ? "bc-pill--ok"
      : "bc-pill--warn";

  const recentConvs = Array.isArray(state.recentConversations) ? state.recentConversations : [];
  const activeCid = state.conversationId || ac?.conversationId || "";
  const convPickerHtml =
    recentConvs.length > 0
      ? `<select class="bc-select" id="bc-conv-picker" aria-label="Conversation">
           ${recentConvs
             .map((c) => {
               const shortId = String(c.conversationId || "").slice(0, 8);
               const lbl = c.title ? `${shortId} · ${c.title}` : shortId;
               const pctTag = typeof c.usedPct === "number" ? ` (${c.usedPct}%)` : "";
               return `<option value="${esc(c.conversationId)}" ${c.conversationId === activeCid ? "selected" : ""}>${esc(lbl + pctTag)}</option>`;
             })
             .join("")}
         </select>`
      : `<span class="bc-card-title" style="margin:0;">${esc(t("ctxTitle"))}</span>`;

  const fillTotalPct = usedPctNum !== null ? Math.min(100, Math.max(0, usedPctNum)) : 0;
  const cachedTokens = ac?.cachedTokens;
  const uncachedTokens = ac?.uncachedTokens;
  let meterInnerHtml = "";
  if (
    ctxWin > 0 &&
    typeof cachedTokens === "number" &&
    typeof uncachedTokens === "number" &&
    cachedTokens + uncachedTokens > 0
  ) {
    const cachedPct = Math.min(100, Math.max(0, (cachedTokens / ctxWin) * 100));
    const uncachedPct = Math.min(Math.max(0, fillTotalPct - cachedPct), (uncachedTokens / ctxWin) * 100);
    const fillTone =
      usedPctNum !== null && usedPctNum >= 90
        ? "bc-meter-fill--danger"
        : usedPctNum !== null && usedPctNum >= 75
          ? "bc-meter-fill--warn"
          : "";
    meterInnerHtml = `
      <div class="bc-meter-fill ${fillTone || "bc-meter-fill--cached"}" style="width:${cachedPct.toFixed(2)}%"></div>
      <div class="bc-meter-fill ${fillTone || "bc-meter-fill--uncached"}" style="width:${uncachedPct.toFixed(2)}%"></div>
    `;
  } else {
    const fillTone =
      usedPctNum !== null && usedPctNum >= 90
        ? "bc-meter-fill--danger"
        : usedPctNum !== null && usedPctNum >= 75
          ? "bc-meter-fill--warn"
          : "bc-meter-fill--uncached";
    meterInnerHtml = `<div class="bc-meter-fill ${fillTone}" style="width:${fillTotalPct.toFixed(2)}%"></div>`;
  }

  const remainingTok = ac?.remainingTokens ?? (ctxWin > 0 && typeof ctxTokens === "number" ? Math.max(0, ctxWin - ctxTokens) : null);
  const compactionsCount = ac?.compactions ?? lt?.compactions ?? 0;
  const apiLimit = ac?.apiContextWindow;
  const apiPct = ac?.apiUsedPct;

  const heroHtml = `
    <section class="bc-ctx-hero" aria-label="${esc(t("ctxTitle"))}">
      <div class="bc-ctx-head">
        ${convPickerHtml}
        <div class="bc-ctx-badges">
          ${ac?.model ? `<span class="bc-pill bc-pill--info bc-mono">${esc(ac.model)}</span>` : ""}
          <span class="bc-pill ${sourceCls}">${esc(sourceLabel)}</span>
          ${compactionsCount > 0 ? `<span class="bc-pill bc-pill--info">${esc(t("ctxCompactions"))} ${compactionsCount}×</span>` : ""}
        </div>
      </div>
      <div class="bc-ctx-main">
        <div class="bc-ctx-pct ${pctClass}">${esc(ctxPct)}</div>
        <div class="bc-ctx-nums bc-mono">
          <span><strong>${fmtNum(ctxTokens)}</strong> / ${ctxWin ? fmtNum(ctxWin) : "—"} tokens</span>
          ${remainingTok !== null ? `<span class="bc-muted">${esc(t("ctxRemaining"))} ${fmtNum(remainingTok)}</span>` : ""}
        </div>
      </div>
      <div class="bc-meter-track" role="progressbar" aria-valuenow="${usedPctNum ?? 0}" aria-valuemin="0" aria-valuemax="100">
        ${meterInnerHtml}
      </div>
      <div class="bc-ctx-foot">
        <span>
          ${
            typeof cachedTokens === "number"
              ? `${esc(t("ctxCached"))} ${fmtNum(cachedTokens)} · ${esc(t("ctxUncached"))} ${fmtNum(uncachedTokens ?? 0)}`
              : esc(sourceLabel)
          }
        </span>
        ${
          apiLimit && apiLimit !== ctxWin
            ? `<span class="bc-mono">${esc(t("ctxApiLimit"))} ${fmtNum(apiLimit)}${typeof apiPct === "number" ? ` (${apiPct}%)` : ""}</span>`
            : ""
        }
      </div>
    </section>
  `;

  const cacheHitVal = ac?.cacheHitPct ?? (detail?.matchedExact ? detail?.cacheHitPct : null);
  const cachePct = cacheHitVal !== null && cacheHitVal !== undefined ? `${cacheHitVal}%` : "—";
  const inputTotalVal = ac?.inputTokens ?? (typeof cachedTokens === "number" && typeof uncachedTokens === "number" ? cachedTokens + uncachedTokens : null);
  const cacheSub =
    typeof cachedTokens === "number" && typeof inputTotalVal === "number"
      ? `${fmtNum(cachedTokens)} / ${fmtNum(inputTotalVal)}${typeof ac?.sessionCacheHitPct === "number" ? ` · ${esc(t("ctxSessionAvg"))} ${ac.sessionCacheHitPct}%` : ""}`
      : "—";

  const blocksCount = ac?.blocks ?? detail?.blocks ?? state.sessionTree?.blocks?.length ?? 0;
  const reqsCount = ac?.requests ?? detail?.requests ?? lt?.measuredRequests ?? lt?.plannerTurns ?? 0;
  const savedTokens = ac?.tokensSaved ?? detail?.tokensSaved ?? 0;

  const caps = app.getHostCapabilities() as Record<string, unknown> | undefined;
  const canSendMessage = Boolean(caps?.message);
  const canOpenLinks = caps?.openLinks !== false;

  // Local char-estimate breakdown bar only when official API token telemetry is unavailable
  let segBarHtml = "";
  if (lt?.breakdown && !ac?.hasOfficialTelemetry) {
    const b = lt.breakdown;
    const sum = Math.max(1, b.totalEstimatedTokens || 1);
    const pTool = Math.round((b.toolTokens / sum) * 100);
    const pText = Math.round((b.textTokens / sum) * 100);
    const pThink = Math.max(0, 100 - pTool - pText);
    segBarHtml = `
      <div class="bc-card">
        <div class="bc-section-head">
          <h3>${esc(t("localEstimateTitle"))}</h3>
          <span class="bc-muted">${lt.steps} steps (${lt.userMessages} user · ${lt.toolSteps} tools)</span>
        </div>
        <div class="bc-bar-wrap">
          <div class="bc-seg-bar">
            <div class="bc-seg bc-seg--tool" style="width:${pTool}%"></div>
            <div class="bc-seg bc-seg--text" style="width:${pText}%"></div>
            <div class="bc-seg bc-seg--thinking" style="width:${pThink}%"></div>
          </div>
          <div class="bc-legend">
            <span class="bc-legend-item"><span class="bc-swatch bc-seg--tool"></span>Tools ${fmtNum(b.toolTokens)} (${pTool}%)</span>
            <span class="bc-legend-item"><span class="bc-swatch bc-seg--text"></span>Text ${fmtNum(b.textTokens)} (${pText}%)</span>
            <span class="bc-legend-item"><span class="bc-swatch bc-seg--thinking"></span>Thinking ${fmtNum(b.thinkingTokens)} (${pThink}%)</span>
          </div>
        </div>
      </div>`;
  }

  const panelText = state.pluginStatus?.panel
    ? `<div class="bc-card">
         <div class="bc-section-head">
           <h3>ACP Status (${esc(state.selectedSessionId || "latest")})</h3>
           ${detail?.model ? `<span class="bc-pill bc-pill--info">${esc(detail.model)}</span>` : ""}
         </div>
         <pre class="bc-pre">${esc(state.pluginStatus.panel)}</pre>
       </div>`
    : "";

  const blocks = state.sessionTree?.blocks || [];
  const treeHtml = `
    <div class="bc-card">
      <div class="bc-section-head">
        <h3>${esc(t("blockTree"))}</h3>
        <span class="bc-muted">${blocks.length} block(s)</span>
      </div>
      ${
        blocks.length === 0
          ? `<div class="bc-muted">${esc(t("noBlocks"))}</div>`
          : `<div class="bc-list">
              ${blocks
                .slice(0, 40)
                .map(
                  (b) => `
                  <div class="bc-row bc-row--clickable ${selectedBlockId === b.blockId ? "bc-row--selected" : ""}" data-block-id="${esc(b.blockId)}">
                    <div>
                      <span class="bc-mono"><strong>${esc(b.blockId)}</strong> [T${esc(b.tier)}]</span>
                      <span class="bc-muted" style="margin-left:6px;">${esc(b.startRef && b.endRef ? `${b.startRef}–${b.endRef}` : "")}</span>
                    </div>
                    <span class="bc-pill ${b.active ? "bc-pill--ok" : "bc-pill--info"}">${b.active ? "ACTIVE" : "folded"}</span>
                  </div>`
                )
                .join("")}
             </div>`
      }
      ${
        selectedBlockId
          ? `<div style="margin-top:10px;">
               <div class="bc-section-head">
                 <span class="bc-mono"><strong>${esc(selectedBlockId)}</strong></span>
                 <div style="display:flex;gap:6px;">
                   <button class="bc-btn bc-btn--sm" data-block-view="one">Single-tier</button>
                   <button class="bc-btn bc-btn--sm" data-block-view="full">Full</button>
                 </div>
               </div>
               ${
                 selectedBlockContent?.loading
                   ? `<div class="bc-muted">Loading...</div>`
                   : selectedBlockContent?.error
                     ? `<div class="bc-muted">${esc(selectedBlockContent.error)}</div>`
                     : `<pre class="bc-pre">${esc(selectedBlockContent?.text || "")}</pre>`
               }
             </div>`
          : blocks.length > 0
            ? `<div class="bc-muted" style="margin-top:8px;">${esc(t("selectBlockHint"))}</div>`
            : ""
      }
    </div>`;

  const thirdKpi = routed
    ? `<div class="bc-card">
         <div class="bc-card-title">${esc(t("blocks"))}</div>
         <div class="bc-kpi-val">${esc(blocksCount)}</div>
         <div class="bc-kpi-sub">${esc(t("requests"))}: ${reqsCount}</div>
       </div>`
    : `<div class="bc-card">
         <div class="bc-card-title">${esc(t("compactionsKpi"))}</div>
         <div class="bc-kpi-val">${esc(reqsCount)} <span class="bc-muted">/ ${compactionsCount}×</span></div>
         <div class="bc-kpi-sub">${lt ? `${lt.userMessages} user · ${lt.steps} steps` : "—"}</div>
       </div>`;

  const fourthKpi = routed
    ? `<div class="bc-card">
         <div class="bc-card-title">${esc(t("saved"))}</div>
         <div class="bc-kpi-val">${fmtNum(savedTokens)}</div>
         <div class="bc-kpi-sub">${detail?.savedUsd !== undefined ? `~$${Number(detail.savedUsd).toFixed(2)}` : "tokens"}</div>
       </div>`
    : `<div class="bc-card">
         <div class="bc-card-title">${esc(t("remainingKpi"))}</div>
         <div class="bc-kpi-val">${fmtNum(remainingTok)}</div>
         <div class="bc-kpi-sub">${ctxWin ? `/ ${fmtNum(ctxWin)}` : "—"}</div>
       </div>`;

  return `
    ${banner}
    ${heroHtml}
    <div class="bc-grid">
      <div class="bc-card">
        <div class="bc-card-title">${esc(t("ctxTokens"))}</div>
        <div class="bc-kpi-val">${fmtNum(ctxTokens)}</div>
        <div class="bc-kpi-sub">${ctxWin ? `/ ${fmtNum(ctxWin)} (${ctxPct})` : sourceLabel}</div>
      </div>
      <div class="bc-card">
        <div class="bc-card-title">${esc(t("cacheHit"))}</div>
        <div class="bc-kpi-val">${esc(cachePct)}</div>
        <div class="bc-kpi-sub">${cacheSub}</div>
      </div>
      ${thirdKpi}
      ${fourthKpi}
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;">
      ${!safeMode && canOpenLinks && state.webUiUrl ? `<button class="bc-btn bc-btn--primary" data-action="open-web">${esc(t("openWeb"))}</button>` : ""}
      ${canSendMessage ? `<button class="bc-btn" data-action="send-acp">${esc(t("askAcp"))}</button>` : ""}
    </div>
    ${segBarHtml}
    ${panelText}
    ${safeMode ? "" : treeHtml}
  `;
}

function renderOverviewTab(): string {
  const ov = state.overview?.overview;
  const info = state.overview;
  return `
    <div class="bc-grid">
      <div class="bc-card">
        <div class="bc-card-title">Sessions</div>
        <div class="bc-kpi-val">${ov?.sessions ?? 0}</div>
        <div class="bc-kpi-sub">${ov?.live ?? 0} live</div>
      </div>
      <div class="bc-card">
        <div class="bc-card-title">Requests</div>
        <div class="bc-kpi-val">${fmtNum(ov?.requests ?? 0)}</div>
        <div class="bc-kpi-sub">Folds: ${ov?.foldsTotal ?? 0}</div>
      </div>
      <div class="bc-card">
        <div class="bc-card-title">Tokens Saved</div>
        <div class="bc-kpi-val">${fmtNum(ov?.tokensSaved ?? 0)}</div>
        <div class="bc-kpi-sub">Net: ${fmtNum(ov?.netSavedTotal ?? 0)}</div>
      </div>
      <div class="bc-card">
        <div class="bc-card-title">Cache Read / Input</div>
        <div class="bc-kpi-val">${ov?.inputTokens ? `${Math.round((ov.cachedTokens / ov.inputTokens) * 100)}%` : "—"}</div>
        <div class="bc-kpi-sub">${fmtNum(ov?.cachedTokens ?? 0)} / ${fmtNum(ov?.inputTokens ?? 0)}</div>
      </div>
    </div>
    <div class="bc-card">
      <div class="bc-section-head">
        <h3>Proxy Runtime</h3>
        <div style="display:flex;gap:6px;">
          <button class="bc-btn bc-btn--sm" data-proxy-action="start">${esc(t("startProxy"))}</button>
          <button class="bc-btn bc-btn--sm" data-proxy-action="restart">${esc(t("restartProxy"))}</button>
        </div>
      </div>
      <div class="bc-list bc-mono">
        <div class="bc-row"><span>Origin</span><span>${esc(state.proxyOrigin || "—")}</span></div>
        <div class="bc-row"><span>Engine Version</span><span>billion-context ${esc(info?.version || state.diagnostics?.biliVersion || "—")}</span></div>
        <div class="bc-row"><span>Storage</span><span>${esc(info?.storage?.mode || info?.storage?.label || "sqlite")}</span></div>
        <div class="bc-row"><span>Passthrough</span><span>${info?.passthrough?.enabled ? "ON (compression disabled)" : "OFF (compression enabled)"}</span></div>
      </div>
    </div>
  `;
}

function renderSessionsTab(): string {
  const q = sessionFilter.trim().toLowerCase();
  if (state.officialSafeMode !== false) {
    const allLocal = Array.isArray(state.recentConversations) ? state.recentConversations : [];
    const filteredLocal = q
      ? allLocal.filter((c) =>
          `${c.conversationId || ""} ${c.title || ""} ${c.model || ""}`.toLowerCase().includes(q)
        )
      : allLocal;
    const activeCid = state.conversationId || state.activeContext?.conversationId || "";
    return `
      <div class="bc-card">
        <div style="margin-bottom:8px;">
          <input class="bc-input" id="bc-session-filter" type="text" placeholder="${esc(t("searchPlaceholder"))}" value="${esc(sessionFilter)}" />
        </div>
        ${
          filteredLocal.length === 0
            ? `<div class="bc-muted">${esc(t("noLocalSessions"))}</div>`
            : `<div class="bc-list">
                 ${filteredLocal
                   .map(
                     (c) => `
                     <div class="bc-row bc-row--clickable ${c.conversationId === activeCid ? "bc-row--selected" : ""}" data-select-local-conv="${esc(c.conversationId)}">
                       <div style="min-width:0;flex:1;">
                         <div><strong>${esc(c.title || c.conversationId)}</strong></div>
                         <div class="bc-mono bc-muted">${esc(String(c.conversationId || "").slice(0, 8))} · ${esc(c.model || "?")}</div>
                       </div>
                       <div style="text-align:right;white-space:nowrap;">
                         <div><strong>${fmtNum(c.contextTokens)}</strong>${c.contextWindow ? ` / ${fmtNum(c.contextWindow)}` : " tok"}</div>
                         <div class="bc-muted">${typeof c.usedPct === "number" ? `${c.usedPct}%` : "—"}</div>
                       </div>
                     </div>`
                   )
                   .join("")}
               </div>`
        }
      </div>
    `;
  }

  const all = Array.isArray(state.sessions) ? state.sessions : [];
  const filtered = q
    ? all.filter((s) =>
        `${s.id || ""} ${s.title || ""} ${s.label || ""} ${s.model || ""}`.toLowerCase().includes(q)
      )
    : all;

  return `
    <div class="bc-card">
      <div style="margin-bottom:8px;">
        <input class="bc-input" id="bc-session-filter" type="text" placeholder="${esc(t("searchPlaceholder"))}" value="${esc(sessionFilter)}" />
      </div>
      ${
        filtered.length === 0
          ? `<div class="bc-muted">${esc(t("noSessions"))}</div>`
          : `<div class="bc-list">
               ${filtered
                 .map(
                   (s) => `
                   <div class="bc-row bc-row--clickable ${s.id === state.selectedSessionId ? "bc-row--selected" : ""}" data-select-session="${esc(s.id)}">
                     <div style="min-width:0;flex:1;">
                       <div><strong>${esc(s.title || s.label || s.id)}</strong></div>
                       <div class="bc-mono bc-muted">${esc(s.id)} · ${esc(s.model || "?")} · ${esc(s.protocol || "google")}</div>
                     </div>
                     <div style="text-align:right;white-space:nowrap;">
                       <div><strong>${fmtNum(s.contextTokens)}</strong> tok · ${s.blocks ?? 0} blks</div>
                       <div class="bc-muted">hit ${s.cacheHitPct ?? "—"}% · ${s.requests ?? 0} reqs</div>
                     </div>
                   </div>`
                 )
                 .join("")}
             </div>`
      }
    </div>
  `;
}

function renderCacheTab(): string {
  const report = state.cacheReport;
  return `
    <div class="bc-card">
      <div class="bc-section-head">
        <h3>Prompt Cache Ledger (${esc(state.selectedSessionId || "—")})</h3>
        <div style="display:flex;gap:6px;">
          ${report ? `<button class="bc-btn bc-btn--sm" data-copy-key="cache" data-copy-text="${esc(report)}">${copiedKey === "cache" ? esc(t("copied")) : esc(t("copy"))}</button>` : ""}
        </div>
      </div>
      ${
        report
          ? `<pre class="bc-pre">${esc(report)}</pre>`
          : `<div class="bc-muted">${esc(t("cacheEmpty"))}</div>`
      }
    </div>
  `;
}

function renderConfigTab(): string {
  const cmp = state.config?.compress || {};
  const passthrough = Boolean(state.config?.passthrough?.enabled);
  const nudgeGrowthTokens = cmp.nudgeGrowthTokens ?? 50000;
  const modelContextLimit = cmp.modelContextLimit ?? "";
  const minCompressRange = cmp.minCompressRange ?? 5;
  const injectTool = cmp.injectTool !== false;
  const injectNudge = cmp.injectNudge !== false;
  const lean = Boolean(cmp.lean);

  return `
    <div class="bc-card">
      <div class="bc-section-head">
        <h3>${esc(t("tabConfig"))}</h3>
        <span class="bc-mono bc-muted">${esc(state.config?.path || "")}</span>
      </div>
      ${state.config?.parseError ? `<div class="bc-banner" style="margin-bottom:8px;">${esc(state.config.parseError)}</div>` : ""}
      <form id="bc-config-form" class="bc-list" style="gap:10px;">
        <div class="bc-form-grid">
          <div class="bc-field">
            <label>nudgeGrowthTokens (step size)</label>
            <input class="bc-input" name="nudgeGrowthTokens" type="number" value="${esc(nudgeGrowthTokens)}" />
          </div>
          <div class="bc-field">
            <label>modelContextLimit (override, blank=auto)</label>
            <input class="bc-input" name="modelContextLimit" type="number" placeholder="auto" value="${esc(modelContextLimit)}" />
          </div>
          <div class="bc-field">
            <label>minCompressRange (messages)</label>
            <input class="bc-input" name="minCompressRange" type="number" value="${esc(minCompressRange)}" />
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:14px;">
          <label class="bc-check"><input type="checkbox" name="injectTool" ${injectTool ? "checked" : ""} /> compress.injectTool</label>
          <label class="bc-check"><input type="checkbox" name="injectNudge" ${injectNudge ? "checked" : ""} /> compress.injectNudge</label>
          <label class="bc-check"><input type="checkbox" name="lean" ${lean ? "checked" : ""} /> compress.lean</label>
          <label class="bc-check"><input type="checkbox" name="passthrough" ${passthrough ? "checked" : ""} /> passthrough (bypass compression)</label>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <button class="bc-btn bc-btn--primary" type="submit">${esc(t("saveConfig"))}</button>
          ${configFeedback ? `<span class="bc-muted">${esc(configFeedback)}</span>` : ""}
        </div>
      </form>
    </div>
  `;
}

function renderSetupTab(): string {
  const d = state.diagnostics || {};
  const r = d.routing || {};
  if (state.officialSafeMode !== false) {
    const hasResidualProxy = Boolean(r.processCloudCodeUrl || r.userCloudCodeUrl);
    return `
      ${
        hasResidualProxy
          ? `<div class="bc-banner">
               <span>检测到 CLOUD_CODE_URL 环境变量残留，若希望完全直连 Google 官方上游，请在系统中清除该变量。</span>
             </div>`
          : ""
      }
      <div class="bc-card">
        <div class="bc-section-head"><h3>${esc(t("safeStatusTitle"))}</h3></div>
        <div class="bc-muted" style="margin-bottom:8px;">${esc(t("safeComplianceNote"))}</div>
        <div class="bc-list bc-mono">
          <div class="bc-row"><span>Mode</span><span>✓ Official Direct · Zero Proxy</span></div>
          <div class="bc-row"><span>Antigravity Host</span><span>${(() => {
            const av = d.antigravityVersion;
            if (!av?.version) return `— (tested: ${esc(av?.testedVersion || "44.9.1")})`;
            if (av.status === "matched") return `✓ ${esc(av.version)} (adapted)`;
            return `⚠ ${esc(av.version)} (tested: ${esc(av.testedVersion || "44.9.1")})`;
          })()}</span></div>
          <div class="bc-row"><span>Proxy Process</span><span>✓ Disabled</span></div>
          <div class="bc-row"><span>Process CLOUD_CODE_URL</span><span>${r.processCloudCodeUrl ? `⚠ ${esc(r.processCloudCodeUrl)}` : "✓ (unset)"}</span></div>
          <div class="bc-row"><span>User HKCU CLOUD_CODE_URL</span><span>${r.userCloudCodeUrl ? `⚠ ${esc(r.userCloudCodeUrl)}` : "✓ (unset)"}</span></div>
          <div class="bc-row"><span>Telemetry Source</span><span>Antigravity transcript.jsonl + hooks.json</span></div>
          <div class="bc-row"><span>Active Conversation</span><span>${esc(state.conversationId || "—")}</span></div>
        </div>
      </div>
      <div class="bc-card">
        <div class="bc-section-head"><h3>${esc(t("safeMethodsTitle"))}</h3></div>
        <div class="bc-list">
          <div class="bc-row">${esc(t("safeMethod1"))}</div>
          <div class="bc-row">${esc(t("safeMethod2"))}</div>
        </div>
      </div>
    `;
  }

  const cmds = d.commands || {};
  const logLines = logsState?.lines || [];

  const cmdRow = (label: string, cmd: string, key: string) => `
    <div style="margin-bottom:8px;">
      <div class="bc-muted" style="margin-bottom:3px;">${esc(label)}</div>
      <div class="bc-cmd-box">
        <code class="bc-cmd-code">${esc(cmd)}</code>
        <button class="bc-btn bc-btn--sm" data-copy-key="${esc(key)}" data-copy-text="${esc(cmd)}">${copiedKey === key ? esc(t("copied")) : esc(t("copy"))}</button>
      </div>
    </div>`;

  return `
    <div class="bc-card">
      <div class="bc-section-head">
        <h3>${esc(t("doctorTitle"))}</h3>
        <div style="display:flex;gap:6px;">
          <button class="bc-btn bc-btn--sm" data-proxy-action="start">${esc(t("startProxy"))}</button>
          <button class="bc-btn bc-btn--sm" data-proxy-action="restart">${esc(t("restartProxy"))}</button>
        </div>
      </div>
      <div class="bc-list bc-mono">
        <div class="bc-row"><span>Node.js</span><span>${esc(d.nodeVersion || "—")} ${d.nodeSupported ? "✓" : "⚠ needs >=22"}</span></div>
        <div class="bc-row"><span>billion-context</span><span>v${esc(d.biliVersion || "—")}</span></div>
        <div class="bc-row"><span>Proxy</span><span>${d.proxy?.reachable ? `✓ ${esc(d.proxy.origin)} (${esc(d.proxy.source)})` : "✗ offline"}</span></div>
        <div class="bc-row"><span>v1internal Bridge</span><span>${d.bridge?.reachable ? `✓ ${esc(d.bridge.origin)} (repaired=${d.bridge.stats?.repairedSideCalls ?? 0})` : "✗ offline"}</span></div>
        <div class="bc-row"><span>1M Model Windows</span><span>${d.modelWindowsConfigured ? "✓ 1,048,576 configured" : "⚠ missing (200K fallback)"}</span></div>
        <div class="bc-row"><span>Process CLOUD_CODE_URL</span><span>${esc(r.processCloudCodeUrl || "(unset)")}</span></div>
        <div class="bc-row"><span>User HKCU CLOUD_CODE_URL</span><span>${esc(r.userCloudCodeUrl || "(unset)")}</span></div>
        <div class="bc-row"><span>Antigravity.exe</span><span>${esc(d.binaries?.desktopPath || "not detected")}</span></div>
      </div>
    </div>

    <div class="bc-card">
      <div class="bc-section-head"><h3>${esc(t("setupCmds"))}</h3></div>
      ${cmds.launchDesktopOnce ? cmdRow(t("cmdOnce"), cmds.launchDesktopOnce, "cmd1") : ""}
      ${cmds.launchDesktopRestart ? cmdRow(t("cmdRestart"), cmds.launchDesktopRestart, "cmd2") : ""}
      ${cmds.enablePersistent ? cmdRow(t("cmdEnable"), cmds.enablePersistent, "cmd3") : ""}
      ${cmds.disablePersistent ? cmdRow(t("cmdDisable"), cmds.disablePersistent, "cmd4") : ""}
    </div>

    <div class="bc-card">
      <div class="bc-section-head">
        <h3>${esc(t("logsTitle"))}</h3>
        <button class="bc-btn bc-btn--sm" data-action="fetch-logs">${esc(t("refresh"))}</button>
      </div>
      <div style="margin-bottom:8px;display:flex;gap:6px;">
        <input class="bc-input" id="bc-log-filter" type="text" placeholder="${esc(t("filterLogs"))}" value="${esc(logFilter)}" />
        <button class="bc-btn bc-btn--sm" data-action="fetch-logs">Go</button>
      </div>
      <pre class="bc-pre">${esc(logLines.length > 0 ? logLines.join("\n") : "Click Refresh to load proxy logs.")}</pre>
    </div>
  `;
}

function render() {
  const root = document.getElementById("root");
  if (!root) return;

  const safeMode = state.officialSafeMode !== false;
  if (safeMode && !["session", "sessions", "setup"].includes(activeTab)) {
    activeTab = "session";
  }

  const badge = routingStatusInfo();
  let body = "";
  if (loading && !state.diagnostics && !state.overview) {
    body = `<div class="bc-card bc-muted">${esc(t("loading"))}</div>`;
  } else if (activeTab === "session") body = renderSessionTab();
  else if (activeTab === "overview") body = renderOverviewTab();
  else if (activeTab === "sessions") body = renderSessionsTab();
  else if (activeTab === "cache") body = renderCacheTab();
  else if (activeTab === "config") body = renderConfigTab();
  else if (activeTab === "setup") body = renderSetupTab();

  const tabs: Array<[TabId, string]> = safeMode
    ? [
        ["session", t("tabSession")],
        ["sessions", t("tabLocalSessions")],
        ["setup", t("tabSafeStatus")],
      ]
    : [
        ["session", t("tabSession")],
        ["overview", t("tabOverview")],
        ["sessions", t("tabSessions")],
        ["cache", t("tabCache")],
        ["config", t("tabConfig")],
        ["setup", t("tabSetup")],
      ];

  root.innerHTML = `
    <div class="bc-shell">
      <header class="bc-header">
        <div class="bc-brand">
          <span class="bc-title">${esc(t("title"))}</span>
          <span class="bc-pill ${badge.cls}"><span class="bc-dot"></span>${esc(badge.label)}</span>
        </div>
        <div class="bc-header-actions">
          <button class="bc-btn bc-btn--sm" data-action="toggle-lang">${lang === "zh" ? "EN" : "中文"}</button>
          <button class="bc-btn bc-btn--sm" data-action="refresh" ${loading ? "disabled" : ""}>${esc(t("refresh"))}</button>
        </div>
      </header>

      <nav class="bc-tabs">
        ${tabs
          .map(
            ([id, label]) =>
              `<button class="bc-tab ${activeTab === id ? "bc-tab--active" : ""}" data-tab="${id}">${esc(label)}</button>`
          )
          .join("")}
      </nav>

      ${statusMessage ? `<div class="bc-banner">${esc(statusMessage)}</div>` : ""}

      <main style="display:flex;flex-direction:column;gap:10px;">
        ${body}
      </main>

      ${renderCompressDock()}

      <footer class="bc-footer">
        <span>${esc(t("footerPrefix"))} <button class="bc-link" data-action="open-repo">ranxianglei/billion-context</button></span>
        <span class="bc-mono">${esc(safeMode ? "Official Safe Mode" : state.proxyOrigin || "")}</span>
      </footer>
    </div>
  `;

  bindEvents();
}

function bindEvents() {
  document.querySelectorAll<HTMLElement>("[data-tab]").forEach((el) => {
    el.addEventListener("click", () => {
      const next = el.dataset.tab as TabId;
      activeTab = next;
      if (next === "setup" && !logsState) {
        void fetchLogs();
      }
      render();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-action]").forEach((el) => {
    el.addEventListener("click", async () => {
      const act = el.dataset.action;
      if (act === "toggle-lang") {
        lang = lang === "zh" ? "en" : "zh";
        render();
      } else if (act === "refresh") {
        await refreshDashboard({
          conversationId: selectedConversationId || undefined,
          sessionId: selectedConversationId ? undefined : state.selectedSessionId || undefined,
          tab: activeTab,
        });
      } else if (act === "goto-setup") {
        activeTab = "setup";
        if (!logsState) void fetchLogs();
        render();
      } else if (act === "open-web" && state.webUiUrl) {
        await app.openLink({ url: state.webUiUrl });
      } else if (act === "open-repo") {
        await app.openLink({ url: "https://github.com/ranxianglei/billion-context" });
      } else if (act === "send-acp") {
        await app.sendMessage({
          role: "user",
          content: [{ type: "text", text: "/acp" }],
        });
      } else if (act === "copy-prepared" && preparedCompactText) {
        const ok = await copyToClipboardRobust(preparedCompactText);
        if (ok) {
          copiedKey = "prepared";
          compressFeedback = t("copySuccess");
          dockFeedbackTone = "ok";
          render();
          setTimeout(() => {
            if (copiedKey === "prepared") {
              copiedKey = "";
              render();
            }
          }, 1500);
        } else {
          pendingSelectCompactInput = true;
          compressFeedback = t("copyManual");
          dockFeedbackTone = "warn";
          render();
        }
      } else if (act === "fetch-logs") {
        await fetchLogs();
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-select-session]").forEach((el) => {
    el.addEventListener("click", () => {
      const sid = el.dataset.selectSession;
      if (sid) void selectSession(sid);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-block-id]").forEach((el) => {
    el.addEventListener("click", () => {
      const bid = el.dataset.blockId;
      if (bid) void inspectBlock(bid, "full");
    });
  });

  document.querySelectorAll<HTMLElement>("[data-block-view]").forEach((el) => {
    el.addEventListener("click", () => {
      const v = el.dataset.blockView === "one" ? "one" : "full";
      if (selectedBlockId) void inspectBlock(selectedBlockId, v);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-proxy-action]").forEach((el) => {
    el.addEventListener("click", () => {
      const act = el.dataset.proxyAction as "start" | "restart" | "doctor";
      if (act) void runProxyAction(act);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-copy-text]").forEach((el) => {
    el.addEventListener("click", () => {
      const txt = el.dataset.copyText || "";
      const k = el.dataset.copyKey || "copy";
      if (txt) void copyText(txt, k);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-compress-mode]").forEach((el) => {
    el.addEventListener("click", () => {
      const mode = el.dataset.compressMode === "extreme" ? "extreme" : "normal";
      void triggerCompress(mode);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-handoff-mode]").forEach((el) => {
    el.addEventListener("click", () => {
      const mode = el.dataset.handoffMode === "extreme" ? "extreme" : "normal";
      void triggerHandoff(mode);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-select-local-conv]").forEach((el) => {
    el.addEventListener("click", () => {
      const cid = el.dataset.selectLocalConv;
      if (cid) {
        selectedConversationId = cid;
        void refreshDashboard({ conversationId: cid, tab: "session" });
      }
    });
  });

  if (pendingSelectCompactInput) {
    pendingSelectCompactInput = false;
    const cInput = document.getElementById("bc-compact-preview") as HTMLInputElement | null;
    if (cInput) {
      cInput.focus();
      cInput.select();
    }
  }

  const convPicker = document.getElementById("bc-conv-picker") as HTMLSelectElement | null;
  if (convPicker) {
    convPicker.addEventListener("change", () => {
      selectedConversationId = convPicker.value || null;
      void refreshDashboard({ conversationId: selectedConversationId || undefined, tab: "session" });
    });
  }

  const sInput = document.getElementById("bc-session-filter") as HTMLInputElement | null;
  if (sInput) {
    sInput.addEventListener("input", () => {
      sessionFilter = sInput.value;
      render();
      const again = document.getElementById("bc-session-filter") as HTMLInputElement | null;
      if (again) {
        again.focus();
        again.setSelectionRange(sessionFilter.length, sessionFilter.length);
      }
    });
  }

  const lInput = document.getElementById("bc-log-filter") as HTMLInputElement | null;
  if (lInput) {
    lInput.addEventListener("input", () => {
      logFilter = lInput.value;
    });
    lInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") void fetchLogs();
    });
  }

  const cfgForm = document.getElementById("bc-config-form") as HTMLFormElement | null;
  if (cfgForm) {
    cfgForm.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      configFeedback = t("saving");
      render();
      const fd = new FormData(cfgForm);
      const nudgeRaw = Number(fd.get("nudgeGrowthTokens"));
      const limitStr = String(fd.get("modelContextLimit") || "").trim();
      const minRangeRaw = Number(fd.get("minCompressRange"));
      const patch: Record<string, any> = {
        compress: {
          ...(Number.isFinite(nudgeRaw) && nudgeRaw > 0 ? { nudgeGrowthTokens: nudgeRaw } : {}),
          ...(limitStr ? { modelContextLimit: Number(limitStr) } : {}),
          ...(Number.isFinite(minRangeRaw) && minRangeRaw > 0 ? { minCompressRange: minRangeRaw } : {}),
          injectTool: fd.get("injectTool") === "on",
          injectNudge: fd.get("injectNudge") === "on",
          lean: fd.get("lean") === "on",
        },
        passthrough: fd.get("passthrough") === "on",
      };
      try {
        const res = await app.callServerTool({
          name: "app_save_config",
          arguments: { patch },
        });
        const sc = res?.structuredContent as any;
        if (sc?.config) {
          state.config = sc.config;
        }
        configFeedback = t("savedOk");
      } catch (err) {
        configFeedback = err instanceof Error ? err.message : String(err);
      }
      render();
    });
  }
}

// Register handlers BEFORE connect() per MCP Apps contract
app.ontoolinput = () => {
  loading = true;
  render();
};

app.ontoolresult = (result: any) => {
  loading = false;
  if (result?.structuredContent && typeof result.structuredContent === "object") {
    state = result.structuredContent as DashboardState;
    if (state.initialTab) {
      activeTab = normalizeTab(state.initialTab);
      if (activeTab === "setup" && !logsState) void fetchLogs();
    }
  }
  render();
};

app.onhostcontextchanged = (ctx: any) => {
  applyThemeFromHost(ctx);
  render();
};

render();

app
  .connect()
  .then(() => {
    const ctx = app.getHostContext();
    applyThemeFromHost(ctx);
    // If opened directly from entrypoint without prior result, fetch dashboard immediately
    if (!state.diagnostics) {
      void refreshDashboard();
    } else {
      render();
    }
    const maybeSilentRefresh = () => {
      const tag = document.activeElement?.tagName;
      if (tag === "SELECT" || tag === "INPUT" || tag === "TEXTAREA") return;
      if (!document.hidden && !loading && activeTab === "session") {
        void refreshDashboard({
          silent: true,
          conversationId: selectedConversationId || undefined,
          sessionId: selectedConversationId ? undefined : state.selectedSessionId || undefined,
          tab: "session",
        });
      }
    };
    setInterval(maybeSilentRefresh, 5000);
    document.addEventListener("visibilitychange", maybeSilentRefresh);
  })
  .catch((err) => {
    loading = false;
    statusMessage = `MCP App connect error: ${err instanceof Error ? err.message : String(err)}`;
    render();
  });
