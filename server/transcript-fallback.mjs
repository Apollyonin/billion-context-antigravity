import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveModelContextLimits } from "./antigravity-models.mjs";

const MAX_READ_BYTES = 16 * 1024 * 1024;
const UUID_DIR_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMPACTION_TYPES = new Set(["CHECKPOINT", "COMPACTION", "CONTEXT_COMPACTION"]);

function nonNegInt(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

function estimateTokensCjkAware(text) {
  if (typeof text !== "string" || text.length === 0) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjk++;
    }
  }
  const other = text.length - cjk;
  return Math.ceil(cjk * 1.15 + other / 3.8);
}

function readTailUtf8(filePath, maxBytes = MAX_READ_BYTES) {
  const stat = fs.statSync(filePath);
  if (stat.size <= maxBytes) {
    return { text: fs.readFileSync(filePath, "utf8"), partial: false, fileBytes: stat.size };
  }
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(maxBytes);
    const offset = stat.size - maxBytes;
    const readBytes = fs.readSync(fd, buf, 0, maxBytes, offset);
    let str = buf.subarray(0, readBytes).toString("utf8");
    const firstNewline = str.indexOf("\n");
    if (firstNewline >= 0) str = str.slice(firstNewline + 1);
    return { text: str, partial: true, fileBytes: stat.size };
  } finally {
    fs.closeSync(fd);
  }
}

function normalizeStepType(rawType) {
  return String(rawType || "").replace(/^CORTEX_STEP_TYPE_/, "");
}

function stripXmlWrappers(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, " ")
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, " ")
    .replace(/<\/?USER_REQUEST>/gi, " ");
}

function truncateTitle(rawText, maxLen = 72) {
  if (typeof rawText !== "string") return null;
  const cleaned = stripXmlWrappers(rawText).replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.length > maxLen ? `${cleaned.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…` : cleaned;
}

export function resolvePreferredTranscriptPath(transcriptPath) {
  if (!transcriptPath || typeof transcriptPath !== "string") return null;
  const trimmed = transcriptPath.trim();
  if (!trimmed) return null;
  if (/transcript_full\.jsonl$/i.test(trimmed)) {
    const sibling = path.join(path.dirname(trimmed), "transcript.jsonl");
    try {
      const st = fs.statSync(sibling);
      if (st.isFile() && st.size > 0) {
        return sibling;
      }
    } catch {
      // fall through to original path
    }
  }
  return fs.existsSync(trimmed) ? trimmed : null;
}

export function resolveAntigravityBrainRoot(pluginDataDir) {
  const candidates = [
    pluginDataDir,
    process.env.BILI_PLUGIN_DATA?.trim(),
    process.env.PLUGIN_DATA?.trim(),
  ].filter((v) => typeof v === "string" && v.trim().length > 0);

  for (const candidate of candidates) {
    let dir = path.resolve(candidate);
    for (let i = 0; i < 6; i++) {
      if (path.basename(dir).toLowerCase() === "plugin_data") {
        const brain = path.join(path.dirname(dir), "brain");
        if (fs.existsSync(brain)) return brain;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return path.join(os.homedir(), ".gemini", "antigravity", "brain");
}

export function resolveAllAntigravityBrainRoots(pluginDataDir) {
  const geminiRoot = path.join(os.homedir(), ".gemini");
  const candidates = [
    resolveAntigravityBrainRoot(pluginDataDir),
    path.join(geminiRoot, "antigravity", "brain"),
    path.join(geminiRoot, "antigravity-cli", "brain"),
    path.join(geminiRoot, "antigravity-ide", "brain"),
  ];
  const out = [];
  const seen = new Set();
  for (const dir of candidates) {
    if (!dir) continue;
    const norm = path.resolve(dir);
    const key = process.platform === "win32" ? norm.toLowerCase() : norm;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      if (fs.existsSync(norm) && fs.statSync(norm).isDirectory()) {
        out.push(norm);
      }
    } catch {
      // ignore inaccessible candidate
    }
  }
  return out;
}

function parseTranscriptRows(filePath) {
  const { text, partial, fileBytes } = readTailUtf8(filePath);
  const lines = text.split(/\r?\n/);
  const rowMap = new Map();
  let seq = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (!obj || typeof obj !== "object") continue;
    const stepIdx = nonNegInt(obj.step_index);
    const key = stepIdx !== null ? `idx:${stepIdx}` : `seq:${seq}`;
    rowMap.set(key, { order: stepIdx !== null ? stepIdx : seq, obj });
    seq++;
  }

  const rows = Array.from(rowMap.values()).sort((a, b) => a.order - b.order);
  return { rows, partial, fileBytes };
}

function analyzeTranscriptFile(targetPath, fallbackModel) {
  const { rows, partial, fileBytes } = parseTranscriptRows(targetPath);

  let steps = 0;
  let userMessages = 0;
  let plannerTurns = 0;
  let toolSteps = 0;
  let lastTimestamp = null;
  let title = null;
  let compactions = 0;
  let lastCheckpointPos = -1;
  let latestModel = null;
  let latestUsage = null;

  const sessionUsage = {
    inputTokens: 0,
    cachedTokens: 0,
    uncachedTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    measuredRequests: 0,
  };

  let epochStartPos = 0;
  let prevPromptTokens = null;

  for (let i = 0; i < rows.length; i++) {
    const { obj } = rows[i];
    steps++;
    if (obj.created_at) lastTimestamp = obj.created_at;
    const type = normalizeStepType(obj.type);

    if (COMPACTION_TYPES.has(type)) {
      compactions++;
      lastCheckpointPos = i;
      epochStartPos = i + 1;
      prevPromptTokens = null;
    }

    if (type === "USER_INPUT") {
      userMessages++;
      if (!title) {
        const contentStr = typeof obj.content === "string" ? obj.content : "";
        title = truncateTitle(contentStr);
      }
    } else if (type === "PLANNER_RESPONSE") {
      plannerTurns++;
      if (typeof obj.model === "string" && obj.model.trim()) {
        latestModel = obj.model.trim();
      }
      if (Array.isArray(obj.tool_calls)) {
        toolSteps += obj.tool_calls.length;
      }

      const inTok = nonNegInt(obj.input_tokens);
      const cacheRead = nonNegInt(obj.cache_read_tokens) ?? (inTok !== null ? 0 : null);
      const cacheWrite =
        nonNegInt(obj.cache_write_tokens ?? obj.cache_creation_tokens) ?? (inTok !== null ? 0 : null);
      const outTok = nonNegInt(obj.output_tokens);

      if (inTok !== null && cacheRead !== null && cacheWrite !== null) {
        const promptTokens = inTok + cacheRead + cacheWrite;
        if (prevPromptTokens !== null && promptTokens < prevPromptTokens * 0.7) {
          epochStartPos = Math.max(epochStartPos, i);
        }
        prevPromptTokens = promptTokens;
        latestUsage = {
          stepIndex: nonNegInt(obj.step_index) ?? i,
          model: (typeof obj.model === "string" && obj.model.trim()) || latestModel || null,
          promptTokens,
          uncachedTokens: inTok,
          cachedTokens: cacheRead,
          cacheWriteTokens: cacheWrite,
          outputTokens: outTok,
          createdAt: obj.created_at || null,
        };
        sessionUsage.inputTokens += promptTokens;
        sessionUsage.cachedTokens += cacheRead;
        sessionUsage.uncachedTokens += inTok;
        sessionUsage.cacheWriteTokens += cacheWrite;
        sessionUsage.outputTokens += outTok ?? 0;
        sessionUsage.measuredRequests++;
      } else if (outTok !== null) {
        sessionUsage.outputTokens += outTok;
      }
    } else {
      toolSteps++;
    }
  }

  let textTokens = 0;
  let toolTokens = 0;
  let thinkingTokens = 0;
  const breakdownStart = lastCheckpointPos >= 0 ? lastCheckpointPos + 1 : 0;

  for (let i = breakdownStart; i < rows.length; i++) {
    const { obj } = rows[i];
    const type = normalizeStepType(obj.type);
    const contentStr = typeof obj.content === "string" ? obj.content : obj.content ? JSON.stringify(obj.content) : "";
    const thinkingStr = typeof obj.thinking === "string" ? obj.thinking : "";
    const toolsStr = Array.isArray(obj.tool_calls) ? JSON.stringify(obj.tool_calls) : "";

    if (type === "USER_INPUT") {
      textTokens += estimateTokensCjkAware(contentStr);
    } else if (type === "PLANNER_RESPONSE") {
      textTokens += estimateTokensCjkAware(contentStr);
      thinkingTokens += estimateTokensCjkAware(thinkingStr);
      if (toolsStr) {
        toolTokens += estimateTokensCjkAware(toolsStr);
      }
    } else {
      toolTokens += estimateTokensCjkAware(contentStr) + estimateTokensCjkAware(toolsStr);
    }
  }

  const totalEstimatedTokens = textTokens + toolTokens + thinkingTokens;
  const activeModel = latestUsage?.model || latestModel || (typeof fallbackModel === "string" && fallbackModel.trim()) || null;
  const limits = resolveModelContextLimits(activeModel);
  const hasOfficialTelemetry = Boolean(latestUsage);
  const telemetrySource = hasOfficialTelemetry ? "transcript-api-usage" : "transcript-char-estimate";
  const contextTokens = hasOfficialTelemetry ? latestUsage.promptTokens : totalEstimatedTokens;
  const contextWindow = limits.hostSessionWindow;
  const apiContextWindow = limits.apiContextWindow;
  const usedPct =
    contextWindow && contextWindow > 0 && typeof contextTokens === "number"
      ? Number(((contextTokens / contextWindow) * 100).toFixed(1))
      : null;
  const apiUsedPct =
    apiContextWindow && apiContextWindow > 0 && typeof contextTokens === "number"
      ? Number(((contextTokens / apiContextWindow) * 100).toFixed(1))
      : null;
  const remainingTokens =
    contextWindow && contextWindow > 0 && typeof contextTokens === "number"
      ? Math.max(0, contextWindow - contextTokens)
      : null;
  const latestCacheHitPct =
    hasOfficialTelemetry && latestUsage.promptTokens > 0
      ? Number(((latestUsage.cachedTokens / latestUsage.promptTokens) * 100).toFixed(1))
      : null;
  const sessionCacheHitPct =
    sessionUsage.inputTokens > 0
      ? Number(((sessionUsage.cachedTokens / sessionUsage.inputTokens) * 100).toFixed(1))
      : null;

  return {
    source: "local-transcript",
    telemetrySource,
    hasOfficialTelemetry,
    transcriptPath: targetPath,
    fileBytes,
    partialRead: partial,
    model: activeModel,
    title,
    contextTokens,
    contextWindow,
    apiContextWindow,
    windowSource: limits.windowSource,
    usedPct,
    apiUsedPct,
    remainingTokens,
    uncachedTokens: latestUsage?.uncachedTokens ?? null,
    cachedTokens: latestUsage?.cachedTokens ?? null,
    cacheWriteTokens: latestUsage?.cacheWriteTokens ?? null,
    lastOutputTokens: latestUsage?.outputTokens ?? null,
    latestCacheHitPct,
    sessionCacheHitPct,
    measuredRequests: sessionUsage.measuredRequests,
    compactions,
    epochStartStep: rows[epochStartPos]?.order ?? 0,
    sessionTotals: sessionUsage,
    steps,
    userMessages,
    plannerTurns,
    toolSteps,
    breakdown: {
      textTokens,
      toolTokens,
      thinkingTokens,
      totalEstimatedTokens,
    },
    lastTimestamp,
  };
}

export function analyzeLocalTranscript(transcriptPath, options = {}) {
  const { fallbackModel = null } = options && typeof options === "object" ? options : {};
  if (!transcriptPath || typeof transcriptPath !== "string") {
    return null;
  }
  const preferredPath = resolvePreferredTranscriptPath(transcriptPath);
  if (!preferredPath || !fs.existsSync(preferredPath)) {
    return null;
  }
  try {
    let result = analyzeTranscriptFile(preferredPath, fallbackModel);
    if (
      !result.hasOfficialTelemetry &&
      preferredPath !== transcriptPath &&
      fs.existsSync(transcriptPath)
    ) {
      const alt = analyzeTranscriptFile(transcriptPath, fallbackModel);
      if (alt.hasOfficialTelemetry) {
        result = alt;
      }
    }
    return result;
  } catch (err) {
    return {
      source: "local-transcript",
      transcriptPath: preferredPath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function discoverRecentBrainSessions(options = {}) {
  const { brainRoot = null, pluginDataDir = null, limit = 10 } = options && typeof options === "object" ? options : {};
  const roots =
    typeof brainRoot === "string" && brainRoot.trim()
      ? [path.resolve(brainRoot.trim())].filter((r) => fs.existsSync(r))
      : resolveAllAntigravityBrainRoots(pluginDataDir);
  if (roots.length === 0) return [];

  const byId = new Map();
  for (const rootDir of roots) {
    let entries;
    try {
      entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const ent of entries) {
      if (!ent.isDirectory() || ent.isSymbolicLink()) continue;
      if (!UUID_DIR_RE.test(ent.name)) continue;
      const logsDir = path.join(rootDir, ent.name, ".system_generated", "logs");
      const compactPath = path.join(logsDir, "transcript.jsonl");
      const fullPath = path.join(logsDir, "transcript_full.jsonl");
      let chosenPath = null;
      let chosenStat = null;
      for (const p of [compactPath, fullPath]) {
        try {
          const lst = fs.lstatSync(p);
          if (lst.isSymbolicLink() || !lst.isFile() || lst.size <= 0) continue;
          chosenPath = p;
          chosenStat = lst;
          break;
        } catch {
          // try next
        }
      }
      if (chosenPath && chosenStat) {
        const prev = byId.get(ent.name);
        if (!prev || chosenStat.mtimeMs > prev.updatedAtMs) {
          byId.set(ent.name, {
            conversationId: ent.name,
            transcriptPath: chosenPath,
            updatedAtMs: chosenStat.mtimeMs,
          });
        }
      }
    }
  }

  const candidates = Array.from(byId.values());
  candidates.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  const capped = candidates.slice(0, Math.max(1, limit));

  return capped.map((item) => {
    const stats = analyzeLocalTranscript(item.transcriptPath);
    return {
      conversationId: item.conversationId,
      transcriptPath: item.transcriptPath,
      updatedAtMs: item.updatedAtMs,
      model: stats?.model || null,
      contextTokens: stats?.contextTokens ?? null,
      contextWindow: stats?.contextWindow ?? null,
      usedPct: stats?.usedPct ?? null,
      title: stats?.title || null,
      hasOfficialTelemetry: Boolean(stats?.hasOfficialTelemetry),
    };
  });
}

export function searchLocalTranscript(transcriptPath, query, maxMatches = 15) {
  if (!transcriptPath || typeof transcriptPath !== "string" || !fs.existsSync(transcriptPath)) {
    return [];
  }
  const needle = String(query || "").trim();
  if (!needle) return [];
  const lower = needle.toLowerCase();

  try {
    const { text } = readTailUtf8(transcriptPath);
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const matches = [];

    for (let i = lines.length - 1; i >= 0 && matches.length < maxMatches; i--) {
      let obj;
      try {
        obj = JSON.parse(lines[i]);
      } catch {
        continue;
      }
      const chunks = [];
      if (typeof obj.content === "string") chunks.push(obj.content);
      if (typeof obj.thinking === "string") chunks.push(obj.thinking);
      if (Array.isArray(obj.tool_calls)) chunks.push(JSON.stringify(obj.tool_calls));
      const combined = chunks.join("\n");
      const idx = combined.toLowerCase().indexOf(lower);
      if (idx >= 0) {
        const start = Math.max(0, idx - 120);
        const end = Math.min(combined.length, idx + needle.length + 200);
        matches.push({
          source: "local-transcript",
          stepIndex: obj.step_index ?? i,
          type: obj.type || "STEP",
          createdAt: obj.created_at || null,
          snippet: (start > 0 ? "…" : "") + combined.slice(start, end) + (end < combined.length ? "…" : ""),
        });
      }
    }
    return matches;
  } catch {
    return [];
  }
}

function cleanUserText(raw) {
  if (typeof raw !== "string") return "";
  let s = stripXmlWrappers(raw).replace(/\s+/g, " ").trim();
  if (/^\/compact\b/i.test(s)) return "";
  return s;
}

function cleanSnippet(raw, maxLen) {
  if (typeof raw !== "string") return "";
  const cleaned = raw.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return "";
  return cleaned.length > maxLen ? `${cleaned.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…` : cleaned;
}

function extractFilePathsFromText(text, outSet, cap) {
  if (typeof text !== "string" || !text || outSet.size >= cap) return;
  const winRe = /[A-Za-z]:[\\/][^\s"'`<>|)\],;]+/g;
  const relRe = /(?:^|[\s(`"'])((?:[a-zA-Z0-9._-]+\/)+[a-zA-Z0-9._-]+\.[a-zA-Z0-9]{1,8})/g;
  for (const re of [winRe, relRe]) {
    let m;
    while ((m = re.exec(text)) !== null) {
      let candidate = (m[1] || m[0] || "").replace(/[.,:;)\]]+$/, "").replace(/^\.\//, "");
      if (!candidate || candidate.length > 220) continue;
      if (/^https?:/i.test(candidate)) continue;
      outSet.add(candidate);
      if (outSet.size >= cap) return;
    }
  }
}

export function buildTranscriptHandoff(transcriptPath, options = {}) {
  const mode = options?.mode === "extreme" ? "extreme" : "normal";
  const lang = options?.lang === "en" ? "en" : "zh";
  const cid = typeof options?.conversationId === "string" && options.conversationId.trim()
    ? options.conversationId.trim()
    : null;

  if (!transcriptPath || typeof transcriptPath !== "string") {
    return { ok: false, error: "transcriptPath is required" };
  }
  const targetPath = resolvePreferredTranscriptPath(transcriptPath) || (fs.existsSync(transcriptPath) ? transcriptPath : null);
  if (!targetPath) {
    return { ok: false, error: "Transcript file not found" };
  }

  let rows;
  try {
    ({ rows } = parseTranscriptRows(targetPath));
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  const stats = analyzeLocalTranscript(targetPath);
  const maxReqs = mode === "extreme" ? 3 : 6;
  const maxReqChars = mode === "extreme" ? 180 : 360;
  const maxCpChars = mode === "extreme" ? 600 : 1200;
  const maxFiles = mode === "extreme" ? 8 : 16;
  const maxConclusions = mode === "extreme" ? 1 : 2;
  const maxConclusionChars = mode === "extreme" ? 700 : 1400;
  const maxTotalChars = mode === "extreme" ? 2600 : 6000;

  let lastCheckpointPos = -1;
  for (let i = 0; i < rows.length; i++) {
    if (COMPACTION_TYPES.has(normalizeStepType(rows[i].obj.type))) {
      lastCheckpointPos = i;
    }
  }

  const reqSet = new Set();
  for (let i = 0; i < rows.length; i++) {
    const obj = rows[i].obj;
    if (normalizeStepType(obj.type) !== "USER_INPUT") continue;
    const txt = cleanUserText(obj.content);
    if (!txt) continue;
    const clipped = txt.length > maxReqChars ? `${txt.slice(0, maxReqChars - 1)}…` : txt;
    reqSet.add(clipped);
  }
  const userRequests = Array.from(reqSet).slice(-maxReqs);

  let checkpointSummary = "";
  if (lastCheckpointPos >= 0) {
    const cpRaw = typeof rows[lastCheckpointPos].obj.content === "string" ? rows[lastCheckpointPos].obj.content : "";
    checkpointSummary = cleanSnippet(cpRaw.replace(/<\/?CONTEXT_SUMMARY>/gi, "").trim(), maxCpChars);
  }

  const activeStart = lastCheckpointPos >= 0 ? lastCheckpointPos + 1 : 0;
  const fileSet = new Set();
  const conclusions = [];

  for (let i = activeStart; i < rows.length; i++) {
    const obj = rows[i].obj;
    const type = normalizeStepType(obj.type);
    const contentStr = typeof obj.content === "string" ? obj.content : "";
    const toolsStr = Array.isArray(obj.tool_calls) ? JSON.stringify(obj.tool_calls) : "";
    extractFilePathsFromText(contentStr, fileSet, maxFiles);
    if (fileSet.size < maxFiles && toolsStr) {
      extractFilePathsFromText(toolsStr, fileSet, maxFiles);
    }
    if (type === "PLANNER_RESPONSE" && contentStr.trim()) {
      conclusions.push(cleanSnippet(contentStr, maxConclusionChars));
    }
  }
  const filePaths = Array.from(fileSet).slice(0, maxFiles);
  const recentConclusions = conclusions.slice(-maxConclusions);

  const shortId = cid ? cid.slice(0, 8) : path.basename(path.dirname(path.dirname(path.dirname(targetPath)))).slice(0, 8);
  const ctxSummary = stats?.contextTokens != null
    ? `${stats.contextTokens.toLocaleString()}${stats.contextWindow ? ` / ${stats.contextWindow.toLocaleString()} (${stats.usedPct}%)` : ""}`
    : "unknown";

  const sections = [];
  if (lang === "en") {
    sections.push(`# Session Handoff (${mode === "extreme" ? "Extreme" : "Normal"} · from ${shortId}, prior context ${ctxSummary})`);
    if (userRequests.length > 0) {
      sections.push(`## Core User Requests\n${userRequests.map((r, idx) => `${idx + 1}. ${r}`).join("\n")}`);
    }
    if (checkpointSummary) {
      sections.push(`## Prior Checkpoint Summary\n${checkpointSummary}`);
    }
    if (filePaths.length > 0) {
      sections.push(`## Key Files\n${filePaths.map((p) => `- \`${p}\``).join("\n")}`);
    }
    if (recentConclusions.length > 0) {
      sections.push(`## Latest Verified Conclusions\n${recentConclusions.join("\n\n---\n\n")}`);
    }
    sections.push("## Next Step\nContinue cleanly in this fresh official session based on the state above. Inspect referenced files directly if any detail needs verification.");
  } else {
    sections.push(`# 会话交接摘要（${mode === "extreme" ? "极致精简" : "常规接力"} · 源会话 ${shortId}，原上下文 ${ctxSummary}）`);
    if (userRequests.length > 0) {
      sections.push(`## 核心用户需求\n${userRequests.map((r, idx) => `${idx + 1}. ${r}`).join("\n")}`);
    }
    if (checkpointSummary) {
      sections.push(`## 早期压缩摘要\n${checkpointSummary}`);
    }
    if (filePaths.length > 0) {
      sections.push(`## 关键文件路径\n${filePaths.map((p) => `- \`${p}\``).join("\n")}`);
    }
    if (recentConclusions.length > 0) {
      sections.push(`## 最新已验证结论\n${recentConclusions.join("\n\n---\n\n")}`);
    }
    sections.push("## 接续指令\n请基于以上精简上下文在这个全新官方会话中继续处理；如需核对细节可直接读取上述关键文件。");
  }

  let prompt = sections.join("\n\n");
  if (prompt.length > maxTotalChars) {
    prompt = `${prompt.slice(0, maxTotalChars - 1).trimEnd()}…`;
  }

  return {
    ok: true,
    mode,
    lang,
    sourceConversationId: cid,
    prompt,
    promptChars: prompt.length,
    estimatedPromptTokens: estimateTokensCjkAware(prompt),
    originalContextTokens: stats?.contextTokens ?? null,
    contextWindow: stats?.contextWindow ?? null,
    usedPct: stats?.usedPct ?? null,
    model: stats?.model ?? null,
  };
}
