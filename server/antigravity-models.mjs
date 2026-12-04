import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_BRIDGE_PORT = 18797;
export const DEFAULT_UPSTREAM_URL = "https://daily-cloudcode-pa.googleapis.com";
export const GEMINI_1M_WINDOW = 1_048_576;
export const TESTED_ANTIGRAVITY_VERSION = "44.9.1";

function parseSemverTuple(ver) {
  const m = /^\s*v?(\d+)\.(\d+)\.(\d+)/.exec(String(ver || ""));
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function compareSemverTuples(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/**
 * Detect installed Antigravity host version and compare it against TESTED_ANTIGRAVITY_VERSION.
 */
export function detectAntigravityVersion() {
  const candidates = [];
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    candidates.push(
      path.join(localAppData, "Programs", "Antigravity", "version"),
      path.join(localAppData, "antigravity", "version")
    );
  } else if (process.platform === "darwin") {
    candidates.push("/Applications/Antigravity.app/Contents/Resources/version");
  } else {
    candidates.push(
      "/usr/share/antigravity/version",
      "/opt/Antigravity/version",
      path.join(os.homedir(), ".local", "share", "antigravity", "version")
    );
  }

  let version = null;
  let versionFile = null;
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, "utf8").trim();
        if (raw) {
          version = raw;
          versionFile = filePath;
          break;
        }
      }
    } catch {
      // try next candidate
    }
  }

  let status = "unknown";
  if (version) {
    const cur = parseSemverTuple(version);
    const tested = parseSemverTuple(TESTED_ANTIGRAVITY_VERSION);
    if (cur && tested) {
      const cmp = compareSemverTuples(cur, tested);
      status = cmp === 0 ? "matched" : cmp > 0 ? "newer" : "older";
    }
  }

  return {
    version,
    versionFile,
    testedVersion: TESTED_ANTIGRAVITY_VERSION,
    status,
  };
}

export const DEFAULT_ANTIGRAVITY_MODELS = {
  "gemini-4-neon": { context: GEMINI_1M_WINDOW },
  "gemini-4-neon-low": { context: GEMINI_1M_WINDOW },
  "gemini-4-neon-medium": { context: GEMINI_1M_WINDOW },
  "gemini-4-neon-high": { context: GEMINI_1M_WINDOW },
  "gemini-4-neon-xhigh": { context: GEMINI_1M_WINDOW },
  "gemini-4-hydrogen": { context: GEMINI_1M_WINDOW },
  "gemini-4-hydrogen-low": { context: GEMINI_1M_WINDOW },
  "gemini-4-hydrogen-medium": { context: GEMINI_1M_WINDOW },
  "gemini-4-hydrogen-high": { context: GEMINI_1M_WINDOW },
  "gemini-4-hydrogen-xhigh": { context: GEMINI_1M_WINDOW },
  "gemini-4-hydrogen-tiered-high": { context: GEMINI_1M_WINDOW },
  "gemini-4-argon": { context: GEMINI_1M_WINDOW },
  "gemini-4-argon-low": { context: GEMINI_1M_WINDOW },
  "gemini-4-argon-medium": { context: GEMINI_1M_WINDOW },
  "gemini-4-argon-high": { context: GEMINI_1M_WINDOW },
  "gemini-4-argon-xhigh": { context: GEMINI_1M_WINDOW },
  "gemini-pro-orchestrator-neon": { context: GEMINI_1M_WINDOW },
  "gemini-flash-worker-agy": { context: GEMINI_1M_WINDOW },
  "gemini-3.8-flash": { context: GEMINI_1M_WINDOW },
  "gemini-3.5-pro": { context: GEMINI_1M_WINDOW },
  "gemini-3.5-flash": { context: GEMINI_1M_WINDOW },
  "gemini-3.5-flash-lite": { context: GEMINI_1M_WINDOW },
  "gemini-3-pro": { context: GEMINI_1M_WINDOW },
  "gemini-3-flash": { context: GEMINI_1M_WINDOW },
  "gemini-2.5-pro": { context: GEMINI_1M_WINDOW },
  "gemini-2.5-flash": { context: GEMINI_1M_WINDOW },
};

/**
 * Resolve Antigravity active session compaction window (`hostSessionWindow`) and
 * raw provider model window (`apiContextWindow`) for a model identifier.
 */
export function resolveModelContextLimits(modelId) {
  const raw = typeof modelId === "string" ? modelId.trim() : "";
  if (!raw) {
    return {
      modelId: null,
      normalizedId: null,
      hostSessionWindow: null,
      apiContextWindow: null,
      windowSource: null,
    };
  }
  const normalizedId = raw.replace(/^models\//i, "").trim().toLowerCase();
  if (/^gemini-(?:4|3\.8|3\.5|3|2\.5|pro-orchestrator|flash-worker)/i.test(normalizedId) || /^gemini-/i.test(normalizedId)) {
    return {
      modelId: raw,
      normalizedId,
      hostSessionWindow: 512_000,
      apiContextWindow: GEMINI_1M_WINDOW,
      windowSource: "antigravity-session-catalog",
    };
  }
  if (/^claude-(?:opus|sonnet)-(?:4[.-][6-9]|5[.-]\d+)/i.test(normalizedId)) {
    return {
      modelId: raw,
      normalizedId,
      hostSessionWindow: 840_000,
      apiContextWindow: 1_000_000,
      windowSource: "antigravity-session-catalog",
    };
  }
  if (/^claude-/i.test(normalizedId)) {
    return {
      modelId: raw,
      normalizedId,
      hostSessionWindow: 200_000,
      apiContextWindow: 200_000,
      windowSource: "provider-spec",
    };
  }
  if (/^gpt-oss-120b/i.test(normalizedId)) {
    return {
      modelId: raw,
      normalizedId,
      hostSessionWindow: 131_072,
      apiContextWindow: 131_072,
      windowSource: "provider-spec",
    };
  }
  if (/^(?:gpt-5|o3|o4)/i.test(normalizedId)) {
    return {
      modelId: raw,
      normalizedId,
      hostSessionWindow: 200_000,
      apiContextWindow: 400_000,
      windowSource: "provider-spec",
    };
  }
  if (/^gpt-4/i.test(normalizedId)) {
    return {
      modelId: raw,
      normalizedId,
      hostSessionWindow: 128_000,
      apiContextWindow: 128_000,
      windowSource: "provider-spec",
    };
  }
  return {
    modelId: raw,
    normalizedId,
    hostSessionWindow: null,
    apiContextWindow: null,
    windowSource: null,
  };
}

export function resolveBiliConfigPath(overridePath) {
  if (overridePath && String(overridePath).trim()) {
    return path.resolve(String(overridePath).trim());
  }
  if (process.env.BILI_CONFIG_FILE?.trim()) {
    return path.resolve(process.env.BILI_CONFIG_FILE.trim());
  }
  const xdgCfg = process.env.XDG_CONFIG_HOME?.trim();
  const baseCfg = xdgCfg ? path.resolve(xdgCfg) : path.join(os.homedir(), ".config");
  return path.join(baseCfg, "billion-context", "billion-context.json");
}

function readConfigObjectSafe(filePath) {
  if (!fs.existsSync(filePath)) {
    return { exists: false, data: {}, error: null };
  }
  let raw;
  try {
    raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  } catch (err) {
    return { exists: true, data: null, error: err instanceof Error ? err.message : String(err) };
  }
  if (!raw.trim()) {
    return { exists: true, data: {}, error: null };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { exists: true, data: null, error: "config top-level must be a JSON object" };
    }
    return { exists: true, data: parsed, error: null };
  } catch (err) {
    return { exists: true, data: null, error: err instanceof Error ? err.message : String(err) };
  }
}

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const payload = JSON.stringify(data, null, 2) + "\n";
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
  let renamed = false;
  try {
    fs.writeFileSync(tmpPath, payload, "utf8");
    const maxAttempts = process.platform === "win32" ? 5 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        fs.renameSync(tmpPath, filePath);
        renamed = true;
        break;
      } catch (err) {
        const winLock =
          process.platform === "win32" &&
          (err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "EACCES");
        if (!winLock) throw err;
        if (attempt + 1 < maxAttempts) {
          Atomics.wait(sleepBuf, 0, 0, 50);
        } else {
          fs.writeFileSync(filePath, payload, "utf8");
          break;
        }
      }
    }
  } finally {
    if (!renamed) {
      try { fs.unlinkSync(tmpPath); } catch {}
    }
  }
}

export function parseAvailableModelsPayload(jsonObj) {
  const out = {};
  if (!jsonObj || typeof jsonObj !== "object") return out;
  const modelsField = jsonObj.models;

  const recordEntry = (id, info) => {
    if (!id || typeof id !== "string") return;
    const cleanId = id.replace(/^models\//i, "").trim();
    if (!cleanId) return;
    const rec = info && typeof info === "object" ? info : {};
    const rawLimit =
      rec.maxTokens ??
      rec.contextWindow ??
      rec.inputTokenLimit ??
      rec.contextLength;
    let context =
      typeof rawLimit === "number" && Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.floor(rawLimit)
        : undefined;
    if (!context && /^gemini-/i.test(cleanId)) {
      context = GEMINI_1M_WINDOW;
    }
    if (context) {
      out[cleanId] = { context };
    }
  };

  if (Array.isArray(modelsField)) {
    for (const item of modelsField) {
      if (item && typeof item === "object") {
        recordEntry(item.model || item.id || item.name, item);
      }
    }
  } else if (modelsField && typeof modelsField === "object") {
    for (const [key, val] of Object.entries(modelsField)) {
      recordEntry(key, val);
    }
  }
  return out;
}

export function syncAntigravityModelsToBiliConfig(options = {}) {
  const {
    configPath,
    bridgeOrigins = [`http://127.0.0.1:${DEFAULT_BRIDGE_PORT}`],
    upstreamOrigins = [DEFAULT_UPSTREAM_URL],
    extraModels = {},
  } = options;

  const targetPath = resolveBiliConfigPath(configPath);
  const { data, error } = readConfigObjectSafe(targetPath);
  if (error || !data) {
    return {
      changed: false,
      addedCount: 0,
      configPath: targetPath,
      error: error || "unreadable config",
    };
  }

  const origins = [...new Set([...bridgeOrigins, ...upstreamOrigins])]
    .map((u) => String(u || "").trim().replace(/\/+$/, ""))
    .filter((u) => /^https?:\/\/\S+$/i.test(u));

  const catalog = {
    ...DEFAULT_ANTIGRAVITY_MODELS,
    ...(extraModels && typeof extraModels === "object" ? extraModels : {}),
  };

  if (!data.providers || typeof data.providers !== "object" || Array.isArray(data.providers)) {
    data.providers = {};
  }

  let addedCount = 0;
  for (const origin of origins) {
    const existingProvider = data.providers[origin];
    const providerObj =
      existingProvider && typeof existingProvider === "object" && !Array.isArray(existingProvider)
        ? { ...existingProvider }
        : {};
    const existingModels =
      providerObj.models && typeof providerObj.models === "object" && !Array.isArray(providerObj.models)
        ? { ...providerObj.models }
        : {};

    let providerChanged = !existingProvider || !providerObj.models;
    for (const [modelId, spec] of Object.entries(catalog)) {
      if (!spec || typeof spec.context !== "number" || spec.context <= 0) continue;
      if (!Object.prototype.hasOwnProperty.call(existingModels, modelId)) {
        existingModels[modelId] = { context: spec.context };
        addedCount++;
        providerChanged = true;
      }
    }

    if (providerChanged) {
      providerObj.models = existingModels;
      data.providers[origin] = providerObj;
    }
  }

  if (addedCount > 0) {
    atomicWriteJson(targetPath, data);
  }

  return {
    changed: addedCount > 0,
    addedCount,
    configPath: targetPath,
    error: null,
  };
}

export function checkAntigravityModelWindows(options = {}) {
  const {
    configPath,
    bridgeOrigin = `http://127.0.0.1:${DEFAULT_BRIDGE_PORT}`,
    upstreamOrigin = DEFAULT_UPSTREAM_URL,
  } = options;
  const targetPath = resolveBiliConfigPath(configPath);
  const { exists, data, error } = readConfigObjectSafe(targetPath);
  if (!exists || error || !data) {
    return {
      configured: false,
      bridgeConfigured: false,
      upstreamConfigured: false,
      configPath: targetPath,
      error: error || null,
    };
  }
  const providers = data.providers && typeof data.providers === "object" ? data.providers : {};
  const bridgeNeon = providers[bridgeOrigin]?.models?.["gemini-4-neon-xhigh"]?.context;
  const upstreamNeon = providers[upstreamOrigin]?.models?.["gemini-4-neon-xhigh"]?.context;
  const bridgeConfigured = typeof bridgeNeon === "number" && bridgeNeon >= 1_000_000;
  const upstreamConfigured = typeof upstreamNeon === "number" && upstreamNeon >= 1_000_000;
  return {
    configured: bridgeConfigured && upstreamConfigured,
    bridgeConfigured,
    upstreamConfigured,
    bridgeNeon: bridgeNeon ?? null,
    upstreamNeon: upstreamNeon ?? null,
    configPath: targetPath,
    error: null,
  };
}

function parseCliArgs(argv) {
  let bridgePort = DEFAULT_BRIDGE_PORT;
  let upstream = DEFAULT_UPSTREAM_URL;
  let configPath;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--bridge-port" && argv[i + 1]) {
      bridgePort = Number(argv[++i]) || DEFAULT_BRIDGE_PORT;
    } else if (a === "--upstream" && argv[i + 1]) {
      upstream = argv[++i];
    } else if (a === "--config" && argv[i + 1]) {
      configPath = argv[++i];
    }
  }
  return { bridgePort, upstream, configPath };
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const args = parseCliArgs(process.argv.slice(2));
  const res = syncAntigravityModelsToBiliConfig({
    configPath: args.configPath,
    bridgeOrigins: [`http://127.0.0.1:${args.bridgePort}`],
    upstreamOrigins: [args.upstream],
  });
  process.stdout.write(JSON.stringify(res, null, 2) + "\n");
  if (res.error) process.exit(1);
}
