import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_BRIDGE_PORT,
  checkAntigravityModelWindows,
  detectAntigravityVersion,
} from "./antigravity-models.mjs";

export { DEFAULT_BRIDGE_PORT };
export const DEFAULT_LANE_PORT = 18787;
export const DEFAULT_USER_PORT = 8787;
export const DEFAULT_UPSTREAM_URL = "https://daily-cloudcode-pa.googleapis.com";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FALLBACK_PLUGIN_ROOT = path.resolve(__dirname, "..");

export function getPluginRoot() {
  const envRoot = process.env.BILI_PLUGIN_ROOT?.trim();
  return envRoot && envRoot.length > 0 ? path.resolve(envRoot) : FALLBACK_PLUGIN_ROOT;
}

export function getPluginDataDir() {
  const candidates = [
    process.env.BILI_PLUGIN_DATA?.trim(),
    process.env.PLUGIN_DATA?.trim(),
    path.join(getPluginRoot(), ".data"),
  ];
  const dir = path.resolve(candidates.find((v) => v && v.length > 0));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getStateFilePath() {
  return path.join(getPluginDataDir(), "proxy-state.json");
}

export function getBridgeStateFilePath() {
  return path.join(getPluginDataDir(), "bridge-state.json");
}

export function getActiveSessionFilePath() {
  return path.join(getPluginDataDir(), "active-session.json");
}

export function getManagedLogPath() {
  return path.join(getPluginDataDir(), "managed-proxy.log");
}

function getLockFilePath() {
  return path.join(getPluginDataDir(), "proxy-spawn.lock");
}

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

export function readJsonSafe(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function readActiveSession() {
  const data = readJsonSafe(getActiveSessionFilePath());
  if (!data || typeof data !== "object") return { current: null, recent: {} };
  return {
    current: data.current && typeof data.current === "object" ? data.current : null,
    recent: data.recent && typeof data.recent === "object" ? data.recent : {},
  };
}

export function writeActiveSession(entry) {
  if (!entry || typeof entry !== "object") return null;
  const prev = readActiveSession();
  const recent = { ...(prev.recent || {}) };
  const cid = typeof entry.conversationId === "string" ? entry.conversationId.trim() : "";
  if (cid) {
    recent[cid] = { ...(recent[cid] || {}), ...entry, updatedAt: Date.now() };
    const entries = Object.entries(recent).sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
    const trimmed = Object.fromEntries(entries.slice(0, 25));
    const next = { current: recent[cid], recent: trimmed };
    atomicWriteJson(getActiveSessionFilePath(), next);
    return next;
  }
  const next = { current: { ...entry, updatedAt: Date.now() }, recent };
  atomicWriteJson(getActiveSessionFilePath(), next);
  return next;
}

export function isPidAlive(pid) {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export function parseProxyOriginFromBiliUrl(urlStr) {
  if (typeof urlStr !== "string") return null;
  const trimmed = urlStr.trim();
  const idx = trimmed.indexOf("/bili/");
  if (idx <= 0) return null;
  try {
    const u = new URL(trimmed.slice(0, idx));
    if (u.protocol === "http:" || u.protocol === "https:") return u.origin;
  } catch {}
  return null;
}

export async function probeHealth(origin, timeoutMs = 1200) {
  if (typeof origin !== "string" || !/^https?:\/\/\S+$/i.test(origin.trim())) {
    return { ok: false, origin: null, error: "invalid origin" };
  }
  const cleanOrigin = origin.trim().replace(/\/+$/, "");
  try {
    const res = await fetch(`${cleanOrigin}/__bili/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { ok: false, origin: cleanOrigin, status: res.status, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    if (data && data.ok === true) {
      return {
        ok: true,
        origin: cleanOrigin,
        upstream: typeof data.upstream === "string" ? data.upstream : undefined,
        version: typeof data.version === "string" ? data.version : undefined,
        raw: data,
      };
    }
    return { ok: false, origin: cleanOrigin, error: "health payload ok !== true" };
  } catch (err) {
    return { ok: false, origin: cleanOrigin, error: err instanceof Error ? err.message : String(err) };
  }
}

function getUpstreamInstanceFilePaths() {
  const xdgState = process.env.XDG_STATE_HOME?.trim();
  const baseState = xdgState ? path.resolve(xdgState) : path.join(os.homedir(), ".local", "state");
  return [
    path.join(baseState, "billion-context", "proxy-origin"),
    path.join(os.homedir(), ".local", "state", "billion-context", "proxy-origin"),
  ];
}

function readUpstreamInstanceRecord() {
  for (const filePath of getUpstreamInstanceFilePaths()) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = fs.readFileSync(filePath, "utf8").trim();
      if (!raw) continue;
      if (raw.startsWith("{")) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.origin === "string") {
          return {
            origin: parsed.origin.trim(),
            pid: typeof parsed.pid === "number" ? parsed.pid : undefined,
            lane: typeof parsed.lane === "string" ? parsed.lane : undefined,
            filePath,
          };
        }
      } else if (/^https?:\/\/\S+$/i.test(raw)) {
        return { origin: raw, filePath };
      }
    } catch {}
  }
  return null;
}

export function readWindowsUserEnv(varName) {
  if (process.platform !== "win32") return null;
  try {
    const out = execFileSync("reg.exe", ["query", "HKCU\\Environment", "/v", varName], {
      encoding: "utf8",
      timeout: 1500,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const m = new RegExp(`${varName}\\s+REG_(?:SZ|EXPAND_SZ)\\s+(.+)`, "i").exec(out);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

export function resolveBiliEntrypoint() {
  const bundled = path.join(getPluginRoot(), "node_modules", "billion-context", "dist", "index.js");
  if (fs.existsSync(bundled)) {
    return { command: process.execPath, prefixArgs: [bundled], bundledPath: bundled, source: "bundled" };
  }
  const pkgBin = process.platform === "win32" ? "bili.cmd" : "bili";
  return { command: pkgBin, prefixArgs: [], bundledPath: null, source: "global-path" };
}

export function getBundledBiliVersion() {
  try {
    const pkgPath = path.join(getPluginRoot(), "node_modules", "billion-context", "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    return typeof pkg.version === "string" ? pkg.version : null;
  } catch {
    return null;
  }
}

export function getUpstreamLogPath() {
  const xdgState = process.env.XDG_STATE_HOME?.trim();
  const baseState = xdgState ? path.resolve(xdgState) : path.join(os.homedir(), ".local", "state");
  return path.join(baseState, "billion-context", "bili.log");
}

export function getUpstreamConfigPath() {
  if (process.env.BILI_CONFIG_FILE?.trim()) return process.env.BILI_CONFIG_FILE.trim();
  const xdgCfg = process.env.XDG_CONFIG_HOME?.trim();
  const baseCfg = xdgCfg ? path.resolve(xdgCfg) : path.join(os.homedir(), ".config");
  return path.join(baseCfg, "billion-context", "billion-context.json");
}

export async function discoverProxyOrigin(timeoutMs = 900) {
  const candidates = [];
  const pushCandidate = (origin, source, extra = {}) => {
    if (!origin || typeof origin !== "string") return;
    const clean = origin.trim().replace(/\/+$/, "");
    if (!/^https?:\/\/\S+$/i.test(clean)) return;
    if (!candidates.some((c) => c.origin === clean)) {
      candidates.push({ origin: clean, source, ...extra });
    }
  };

  if (process.env.BILI_MCP_PROXY?.trim()) {
    pushCandidate(process.env.BILI_MCP_PROXY.trim(), "env:BILI_MCP_PROXY");
  }
  const procCloudUrl = parseProxyOriginFromBiliUrl(process.env.CLOUD_CODE_URL);
  if (procCloudUrl) {
    pushCandidate(procCloudUrl, "env:CLOUD_CODE_URL");
  }
  const state = readJsonSafe(getStateFilePath());
  if (state?.origin && (state.pid === undefined || isPidAlive(state.pid))) {
    pushCandidate(state.origin, `state:${state.ownedBy || "unknown"}`, { state });
  }
  const userCloudUrl = parseProxyOriginFromBiliUrl(readWindowsUserEnv("CLOUD_CODE_URL"));
  if (userCloudUrl) {
    pushCandidate(userCloudUrl, "user-env:CLOUD_CODE_URL");
  }
  const upstreamInst = readUpstreamInstanceRecord();
  if (upstreamInst?.origin && (upstreamInst.pid === undefined || upstreamInst.pid === 0 || isPidAlive(upstreamInst.pid))) {
    pushCandidate(upstreamInst.origin, "upstream-instance", { instance: upstreamInst });
  }
  pushCandidate(`http://127.0.0.1:${DEFAULT_LANE_PORT}`, "default-lane-port");
  pushCandidate(`http://127.0.0.1:${DEFAULT_USER_PORT}`, "default-user-port");

  for (const cand of candidates) {
    const health = await probeHealth(cand.origin, timeoutMs);
    if (health.ok) {
      return {
        found: true,
        origin: health.origin,
        source: cand.source,
        health,
        state: cand.state || state,
      };
    }
  }
  return { found: false, origin: null, source: null, health: null, state };
}

function isPortFree(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", () => resolve(false));
    srv.listen(port, host, () => {
      srv.close(() => resolve(true));
    });
  });
}

async function findFreePort(startPort = DEFAULT_LANE_PORT, maxPort = DEFAULT_LANE_PORT + 25) {
  for (let p = startPort; p <= maxPort; p++) {
    if (await isPortFree(p)) return p;
  }
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function acquireSpawnLock(staleMs = 30000) {
  const lockPath = getLockFilePath();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: Date.now() }), "utf8");
      fs.closeSync(fd);
      return true;
    } catch (err) {
      if (err?.code !== "EEXIST") return false;
      try {
        const stat = fs.statSync(lockPath);
        const content = readJsonSafe(lockPath);
        const ageMs = Date.now() - stat.mtimeMs;
        const ownerDead = content?.pid && !isPidAlive(content.pid);
        if (ageMs > staleMs || ownerDead) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      return false;
    }
  }
  return false;
}

function releaseSpawnLock() {
  try {
    fs.unlinkSync(getLockFilePath());
  } catch {}
}

let ownedChild = null;
let ownedOrigin = null;
const registeredWatcherOrigins = new Set();

export async function registerProxyWatcher(origin, pid = process.pid) {
  if (!origin || typeof pid !== "number" || !Number.isInteger(pid) || pid <= 1) return false;
  const cleanOrigin = String(origin).trim().replace(/\/+$/, "");
  try {
    const res = await fetch(`${cleanOrigin}/__bili/watcher`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pid }),
      signal: AbortSignal.timeout(1000),
    });
    if (res.ok) {
      registeredWatcherOrigins.add(cleanOrigin);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function attachResult(discovered, action = "attached") {
  const isOwned = discovered.origin === ownedOrigin && ownedChild !== null;
  if (!isOwned && discovered.health?.raw?.watchdog?.armed === true && !registeredWatcherOrigins.has(discovered.origin)) {
    await registerProxyWatcher(discovered.origin, process.pid);
  }
  return {
    ok: true,
    action,
    origin: discovered.origin,
    source: discovered.source,
    health: discovered.health,
    ownedByThisProcess: isOwned,
  };
}

function prepareManagedLogFd() {
  const logPath = getManagedLogPath();
  try {
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 2 * 1024 * 1024) {
      fs.truncateSync(logPath, 0);
    }
  } catch {}
  return fs.openSync(logPath, "a");
}

export async function ensureProxyRunning(options = {}) {
  const { autoStart = true, preferredPort = DEFAULT_LANE_PORT, waitMs = 10000 } = options;

  const existing = await discoverProxyOrigin(900);
  if (existing.found) {
    return attachResult(existing, "attached");
  }

  if (!autoStart) {
    return { ok: false, action: "none", origin: null, error: "no healthy billion-context proxy found" };
  }

  // Wait briefly if another process holds the spawn lock
  let gotLock = acquireSpawnLock();
  if (!gotLock) {
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
      const check = await discoverProxyOrigin(700);
      if (check.found) {
        return attachResult(check, "attached-after-wait");
      }
      gotLock = acquireSpawnLock();
      if (gotLock) break;
    }
  }

  if (!gotLock) {
    return { ok: false, action: "lock-timeout", origin: null, error: "timed out waiting for proxy spawn lock" };
  }

  try {
    // Re-check once inside lock
    const recheck = await discoverProxyOrigin(700);
    if (recheck.found) {
      return attachResult(recheck, "attached");
    }

    const port = await findFreePort(preferredPort);
    const origin = `http://127.0.0.1:${port}`;
    const entry = resolveBiliEntrypoint();
    const args = [...entry.prefixArgs, "--host", "127.0.0.1", "--port", String(port), "--no-auto-update"];
    const logFd = prepareManagedLogFd();

    let child;
    try {
      child = spawn(entry.command, args, {
        cwd: getPluginRoot(),
        env: { ...process.env, ACP_AUTO_UPDATE: "0" },
        stdio: ["ignore", logFd, logFd],
        windowsHide: true,
        shell: process.platform === "win32" && entry.command.endsWith(".cmd"),
      });
    } finally {
      try { fs.closeSync(logFd); } catch {}
    }

    ownedChild = child;
    ownedOrigin = origin;

    let earlyExit = null;
    child.once("exit", (code, signal) => {
      earlyExit = `code=${code} signal=${signal}`;
      if (ownedChild === child) {
        ownedChild = null;
        ownedOrigin = null;
      }
    });

    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      if (earlyExit) {
        return {
          ok: false,
          action: "spawn-exited",
          origin: null,
          error: `proxy exited immediately (${earlyExit}); inspect ${getManagedLogPath()}`,
        };
      }
      const health = await probeHealth(origin, 500);
      if (health.ok) {
        const version = health.version || getBundledBiliVersion() || "unknown";
        atomicWriteJson(getStateFilePath(), {
          origin,
          port,
          pid: child.pid,
          ownedBy: "mcp-server",
          startedAt: new Date().toISOString(),
          version,
        });
        return {
          ok: true,
          action: "started",
          origin,
          port,
          pid: child.pid,
          version,
          health,
          ownedByThisProcess: true,
        };
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    try { child.kill(); } catch {}
    ownedChild = null;
    ownedOrigin = null;
    return {
      ok: false,
      action: "spawn-timeout",
      origin: null,
      error: `proxy did not become healthy within ${waitMs}ms; inspect ${getManagedLogPath()}`,
    };
  } finally {
    releaseSpawnLock();
  }
}

export async function stopManagedProxy() {
  const child = ownedChild;
  if (!child || !child.pid) return { stopped: false, reason: "no-owned-proxy" };
  const pid = child.pid;
  ownedChild = null;
  ownedOrigin = null;
  try {
    child.kill("SIGTERM");
  } catch {}
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline && isPidAlive(pid)) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (isPidAlive(pid)) {
    try { child.kill("SIGKILL"); } catch {}
  }
  const state = readJsonSafe(getStateFilePath());
  if (state?.pid === pid) {
    try { fs.unlinkSync(getStateFilePath()); } catch {}
  }
  return { stopped: true, pid };
}

export async function restartManagedProxy() {
  const existing = await discoverProxyOrigin(700);
  if (existing.found && !ownedChild) {
    // External proxy running; try graceful restart only if it matches state ownedBy=mcp-server and not externally launched
    const state = readJsonSafe(getStateFilePath());
    if (state?.origin === existing.origin && state?.ownedBy === "mcp-server" && isPidAlive(state.pid)) {
      try {
        await fetch(`${existing.origin}/__bili/shutdown`, {
          method: "POST",
          signal: AbortSignal.timeout(1500),
        });
        await new Promise((r) => setTimeout(r, 400));
      } catch {}
    } else {
      return {
        ok: true,
        action: "external-proxy-untouched",
        origin: existing.origin,
        source: existing.source,
        note: "Attached to externally managed proxy; left running untouched.",
      };
    }
  }
  await stopManagedProxy();
  return ensureProxyRunning({ autoStart: true });
}

export function detectAntigravityBinaries() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const desktopCandidates = [
    path.join(localAppData, "Programs", "Antigravity", "Antigravity.exe"),
    path.join(localAppData, "antigravity", "Antigravity.exe"),
  ];
  const desktopPath = desktopCandidates.find((p) => fs.existsSync(p)) || null;

  const cliCandidates = [
    path.join(localAppData, "agy", "bin", "agy.exe"),
    path.join(os.homedir(), ".local", "bin", "agy"),
  ];
  const cliPath = cliCandidates.find((p) => fs.existsSync(p)) || null;
  return { desktopPath, cliPath };
}

export async function probeBridgeHealth(origin, timeoutMs = 800) {
  if (typeof origin !== "string" || !/^https?:\/\/\S+$/i.test(origin.trim())) {
    return { ok: false, origin: null, error: "invalid origin" };
  }
  const cleanOrigin = origin.trim().replace(/\/+$/, "");
  try {
    const res = await fetch(`${cleanOrigin}/__bili_bridge/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { ok: false, origin: cleanOrigin, status: res.status, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    if (data && data.ok === true) {
      return {
        ok: true,
        origin: cleanOrigin,
        upstream: typeof data.upstream === "string" ? data.upstream : undefined,
        port: typeof data.port === "number" ? data.port : undefined,
        stats: data.stats || null,
        rememberedMeta: data.rememberedMeta || null,
      };
    }
    return { ok: false, origin: cleanOrigin, error: "bridge health ok !== true" };
  } catch (err) {
    return { ok: false, origin: cleanOrigin, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function discoverBridgeOrigin(timeoutMs = 800) {
  const candidates = [];
  const push = (origin, source) => {
    if (!origin || typeof origin !== "string") return;
    const clean = origin.trim().replace(/\/+$/, "");
    if (!/^https?:\/\/\S+$/i.test(clean)) return;
    if (!candidates.some((c) => c.origin === clean)) candidates.push({ origin: clean, source });
  };
  const bState = readJsonSafe(getBridgeStateFilePath());
  if (bState?.origin && (bState.pid === undefined || isPidAlive(bState.pid))) {
    push(bState.origin, `state:${bState.ownedBy || "bridge"}`);
  }
  push(`http://127.0.0.1:${DEFAULT_BRIDGE_PORT}`, "default-bridge-port");

  for (const cand of candidates) {
    const h = await probeBridgeHealth(cand.origin, timeoutMs);
    if (h.ok) {
      return {
        reachable: true,
        origin: h.origin,
        source: cand.source,
        upstream: h.upstream || null,
        stats: h.stats || null,
        rememberedMeta: h.rememberedMeta || null,
      };
    }
  }
  return {
    reachable: false,
    origin: null,
    source: null,
    upstream: null,
    stats: null,
    rememberedMeta: null,
  };
}

export async function getRoutingDiagnostics() {
  const activeSession = readActiveSession();
  const processCloudCodeUrl = process.env.CLOUD_CODE_URL?.trim() || null;
  const userCloudCodeUrl = readWindowsUserEnv("CLOUD_CODE_URL");
  const effectiveCloudCodeUrl = processCloudCodeUrl || userCloudCodeUrl || null;
  const processRouted = Boolean(processCloudCodeUrl && processCloudCodeUrl.includes("/bili/"));
  const userRouted = Boolean(userCloudCodeUrl && userCloudCodeUrl.includes("/bili/"));
  const activeSessionRouted = Boolean(activeSession.current?.routed);
  const [proxyCheck, bridgeCheck] = await Promise.all([
    discoverProxyOrigin(800),
    discoverBridgeOrigin(800),
  ]);
  const binaries = detectAntigravityBinaries();
  const nodeMajor = Number.parseInt(process.versions.node.split(".")[0] || "0", 10);
  const biliVersion = getBundledBiliVersion();
  const pluginRoot = getPluginRoot();
  const upstreamConfigPath = getUpstreamConfigPath();

  const wireRoutingActive = processRouted || activeSessionRouted;
  const pendingRestart = !wireRoutingActive && userRouted;
  const targetBridgeOrigin = bridgeCheck.origin || `http://127.0.0.1:${DEFAULT_BRIDGE_PORT}`;
  const modelWindows = checkAntigravityModelWindows({
    configPath: upstreamConfigPath,
    bridgeOrigin: targetBridgeOrigin,
    upstreamOrigin: DEFAULT_UPSTREAM_URL,
  });
  const legacyDirectV1Internal = Boolean(
    effectiveCloudCodeUrl &&
      effectiveCloudCodeUrl.includes("/bili/https://daily-cloudcode-pa.googleapis.com")
  );

  return {
    nodeVersion: process.version,
    nodeSupported: nodeMajor >= 22,
    biliVersion,
    pluginRoot,
    pluginDataDir: getPluginDataDir(),
    upstreamConfigPath,
    upstreamLogPath: getUpstreamLogPath(),
    managedLogPath: getManagedLogPath(),
    proxy: {
      reachable: proxyCheck.found,
      origin: proxyCheck.origin,
      source: proxyCheck.source,
      upstream: proxyCheck.health?.upstream || null,
      version: proxyCheck.health?.version || biliVersion,
    },
    bridge: bridgeCheck,
    modelWindowsConfigured: modelWindows.configured,
    modelWindows,
    routing: {
      wireRoutingActive,
      processRouted,
      userEnvRouted: userRouted,
      pendingRestart,
      legacyDirectV1Internal,
      processCloudCodeUrl,
      userCloudCodeUrl,
      effectiveCloudCodeUrl,
      expectedDefaultUpstream: DEFAULT_UPSTREAM_URL,
      recommendedUrl: `${proxyCheck.origin || `http://127.0.0.1:${DEFAULT_LANE_PORT}`}/bili/${targetBridgeOrigin}`,
    },
    activeSession: activeSession.current,
    antigravityVersion: detectAntigravityVersion(),
    binaries,
    commands: {
      launchDesktopOnce: `powershell -ExecutionPolicy Bypass -File "${path.join(pluginRoot, "scripts", "launch-antigravity.ps1")}"`,
      launchDesktopRestart: `powershell -ExecutionPolicy Bypass -File "${path.join(pluginRoot, "scripts", "launch-antigravity.ps1")}" -Restart`,
      launchCli: `powershell -ExecutionPolicy Bypass -File "${path.join(pluginRoot, "scripts", "launch-antigravity.ps1")}" -Cli`,
      enablePersistent: `powershell -ExecutionPolicy Bypass -File "${path.join(pluginRoot, "scripts", "setup-routing.ps1")}" -Enable`,
      disablePersistent: `powershell -ExecutionPolicy Bypass -File "${path.join(pluginRoot, "scripts", "setup-routing.ps1")}" -Disable`,
      createShortcut: `powershell -ExecutionPolicy Bypass -File "${path.join(pluginRoot, "scripts", "setup-routing.ps1")}" -CreateShortcut`,
      doctor: `powershell -ExecutionPolicy Bypass -File "${path.join(pluginRoot, "scripts", "doctor.ps1")}"`,
    },
  };
}
