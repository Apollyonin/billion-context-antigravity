import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import {
  DEFAULT_BRIDGE_PORT,
  DEFAULT_UPSTREAM_URL,
  parseAvailableModelsPayload,
  syncAntigravityModelsToBiliConfig,
} from "./antigravity-models.mjs";
import { getPluginDataDir } from "./proxy-manager.mjs";

const V1_MODEL_RE = /\/v1internal:(?:streamGenerateContent|generateContent|countTokens)\b/;
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "proxy-connection",
  "upgrade",
  "host",
  "te",
  "trailers",
  "x-bili-hop",
]);

function getMetaStatePath(dataDirOverride) {
  const dir = dataDirOverride ? path.resolve(dataDirOverride) : getPluginDataDir();
  return path.join(dir, "v1internal-meta.json");
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, obj) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, filePath);
  } catch {
    // non-fatal
  }
}

function hashAuth(authHeader) {
  if (typeof authHeader !== "string" || !authHeader.trim()) return "anon";
  return crypto.createHash("sha256").update(authHeader.trim()).digest("hex").slice(0, 16);
}

function isLoopbackHost(hostname) {
  const h = String(hostname || "").replace(/^\[|\]$/g, "").toLowerCase();
  return (
    h === "localhost" ||
    h === "::1" ||
    h === "0.0.0.0" ||
    h === "0:0:0:0:0:0:0:1" ||
    h.startsWith("127.") ||
    h.startsWith("::ffff:127.")
  );
}

function matchesNoProxy(hostname, noProxyList) {
  if (!noProxyList) return false;
  const h = String(hostname || "").toLowerCase();
  for (const raw of String(noProxyList).split(/[,;]/)) {
    const pat = raw.trim().toLowerCase();
    if (!pat) continue;
    if (pat === "*" || pat === h) return true;
    if (pat === "<local>" && !h.includes(".")) return true;
    if (pat.startsWith("*.") && (h === pat.slice(2) || h.endsWith(pat.slice(1)))) return true;
    if (pat.startsWith(".") && (h === pat.slice(1) || h.endsWith(pat))) return true;
    if (pat.endsWith("*") && h.startsWith(pat.slice(0, -1))) return true;
    if (h.endsWith("." + pat)) return true;
  }
  return false;
}

let winProxyCache = { at: 0, value: null };

function readWindowsProxySettings() {
  if (process.platform !== "win32") return null;
  const now = Date.now();
  if (now - winProxyCache.at < 15_000) return winProxyCache.value;
  let result = null;
  try {
    const out = execFileSync(
      "reg.exe",
      ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"],
      { encoding: "utf8", timeout: 1200, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
    );
    const enabledMatch = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(out);
    const enabled = enabledMatch ? Number.parseInt(enabledMatch[1], 16) === 1 : false;
    const serverMatch = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(out);
    const overrideMatch = /ProxyOverride\s+REG_SZ\s+([^\r\n]+)/i.exec(out);
    if (enabled && serverMatch) {
      const rawServer = serverMatch[1].trim();
      let httpsProxy = null;
      let httpProxy = null;
      if (rawServer.includes("=")) {
        for (const part of rawServer.split(";")) {
          const [k, v] = part.split("=", 2);
          if (!k || !v) continue;
          const proto = k.trim().toLowerCase();
          const val = v.trim().startsWith("http") ? v.trim() : `http://${v.trim()}`;
          if (proto === "https") httpsProxy = val;
          if (proto === "http") httpProxy = val;
        }
      } else {
        const val = rawServer.startsWith("http") ? rawServer : `http://${rawServer}`;
        httpsProxy = val;
        httpProxy = val;
      }
      result = {
        httpsProxy: httpsProxy || httpProxy,
        httpProxy: httpProxy || httpsProxy,
        override: overrideMatch ? overrideMatch[1].trim() : "",
      };
    }
  } catch {
    result = null;
  }
  winProxyCache = { at: now, value: result };
  return result;
}

function resolveOutboundProxyUrl(targetUrl, explicitProxy) {
  if (isLoopbackHost(targetUrl.hostname)) return null;
  if (explicitProxy) return explicitProxy;

  const noProxy = process.env.NO_PROXY || process.env.no_proxy || "";
  if (matchesNoProxy(targetUrl.hostname, noProxy)) return null;

  const envProxy =
    process.env.BILI_UPSTREAM_PROXY ||
    (targetUrl.protocol === "https:"
      ? process.env.HTTPS_PROXY || process.env.https_proxy
      : process.env.HTTP_PROXY || process.env.http_proxy) ||
    process.env.ALL_PROXY ||
    process.env.all_proxy;
  if (envProxy && /^https?:\/\/\S+$/i.test(envProxy.trim())) {
    return envProxy.trim();
  }

  const win = readWindowsProxySettings();
  if (win && !matchesNoProxy(targetUrl.hostname, win.override)) {
    return targetUrl.protocol === "https:" ? win.httpsProxy : win.httpProxy;
  }
  return null;
}

function readStreamBuffer(stream, maxBytes = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    stream.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        stream.destroy();
        reject(new Error(`body exceeded ${maxBytes} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

function decodeContentBuffer(buf, contentEncoding) {
  const enc = String(contentEncoding || "").toLowerCase().trim();
  if (!enc || enc === "identity") return buf;
  try {
    if (enc.includes("gzip")) return zlib.gunzipSync(buf);
    if (enc.includes("deflate")) return zlib.inflateSync(buf);
    if (enc.includes("br")) return zlib.brotliDecompressSync(buf);
  } catch {
    // return raw buffer if decompression fails
  }
  return buf;
}

function cleanRequestHeaders(rawHeaders, extra = {}) {
  const out = {};
  for (const [k, v] of Object.entries(rawHeaders || {})) {
    if (v === undefined) continue;
    const lk = k.toLowerCase();
    if (HOP_BY_HOP.has(lk)) continue;
    out[lk] = v;
  }
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete out[k.toLowerCase()];
    else out[k.toLowerCase()] = v;
  }
  return out;
}

function sanitizeBareGeminiInner(parsed, urlPath, rememberedMeta) {
  const inner = { ...parsed };
  delete inner.prompt_cache_key;
  delete inner.stream;
  delete inner.store;

  if (typeof inner.systemInstruction === "string") {
    inner.systemInstruction = {
      role: "user",
      parts: [{ text: inner.systemInstruction }],
    };
  } else if (
    inner.systemInstruction &&
    typeof inner.systemInstruction === "object" &&
    !Array.isArray(inner.systemInstruction)
  ) {
    const si = { ...inner.systemInstruction };
    if (Array.isArray(si.parts) && si.parts.length > 1) {
      const cleanedParts = si.parts.filter(
        (p) => !(p && typeof p === "object" && Object.keys(p).length === 1 && p.text === "")
      );
      if (cleanedParts.length > 0) si.parts = cleanedParts;
    }
    if (!si.role) si.role = "user";
    inner.systemInstruction = si;
  }

  if (Array.isArray(inner.contents)) {
    inner.contents = inner.contents.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      const copy = { ...item };
      if (Array.isArray(copy.parts) && copy.parts.length > 1) {
        const cleaned = copy.parts.filter(
          (p) => !(p && typeof p === "object" && Object.keys(p).length === 1 && p.text === "")
        );
        if (cleaned.length > 0) copy.parts = cleaned;
      }
      return copy;
    });
  }

  if (!urlPath.includes(":countTokens") && !inner.sessionId) {
    inner.sessionId = rememberedMeta.sessionId || "-3750763034362895579";
  }

  return inner;
}

export function wrapBareGeminiToV1Internal(parsed, urlPath, rememberedMeta = {}) {
  const inner = sanitizeBareGeminiInner(parsed, urlPath, rememberedMeta);
  return {
    project: rememberedMeta.project || "aicode-consumers",
    requestId: `bili-side/${crypto.randomUUID()}`,
    model: rememberedMeta.model || "gemini-4-neon-xhigh",
    userAgent: rememberedMeta.userAgent || "antigravity",
    requestType: "agent",
    request: inner,
  };
}

function unwrapSingleObj(obj) {
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    if (obj.response && typeof obj.response === "object" && !Array.isArray(obj.response)) {
      return obj.response;
    }
  }
  return obj;
}

export function unwrapV1ResponseText(text, contentType = "", urlPath = "") {
  const normalized = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const trimmed = normalized.trimStart();
  const looksSse =
    String(contentType).toLowerCase().includes("text/event-stream") ||
    urlPath.includes("alt=sse") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("event:");

  if (looksSse) {
    const rawFrames = normalized.split("\n\n");
    const outFrames = [];
    for (const frame of rawFrames) {
      if (!frame.trim()) continue;
      const lines = frame.split("\n");
      const dataParts = [];
      let firstDataIdx = -1;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith("data:")) {
          if (firstDataIdx < 0) firstDataIdx = i;
          dataParts.push(lines[i].charAt(5) === " " ? lines[i].slice(6) : lines[i].slice(5));
        }
      }
      if (firstDataIdx < 0) {
        outFrames.push(frame);
        continue;
      }
      const payload = dataParts.join("\n").trim();
      if (!payload || payload === "[DONE]") {
        outFrames.push(frame);
        continue;
      }
      try {
        const parsed = JSON.parse(payload);
        const unwrapped = unwrapSingleObj(parsed);
        const nextLines = [];
        for (let i = 0; i < lines.length; i++) {
          if (i === firstDataIdx) {
            nextLines.push(`data: ${JSON.stringify(unwrapped)}`);
          } else if (!lines[i].startsWith("data:")) {
            nextLines.push(lines[i]);
          }
        }
        outFrames.push(nextLines.join("\n"));
      } catch {
        outFrames.push(frame);
      }
    }
    return outFrames.length > 0 ? outFrames.join("\n\n") + "\n\n" : normalized;
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return JSON.stringify(parsed.map((item) => unwrapSingleObj(item)));
    }
    if (parsed && typeof parsed === "object") {
      return JSON.stringify(unwrapSingleObj(parsed));
    }
  } catch {
    // leave untouched if non-JSON
  }
  return text;
}

function openTunnelRequest(targetUrl, proxyUrlStr, method, headers, timeoutMs = 180_000) {
  return new Promise((resolve, reject) => {
    const proxyUrl = new URL(proxyUrlStr);
    const targetPort = Number(targetUrl.port || (targetUrl.protocol === "https:" ? 443 : 80));
    const proxyPort = Number(proxyUrl.port || (proxyUrl.protocol === "https:" ? 443 : 80));
    const authority = `${targetUrl.hostname}:${targetPort}`;

    const connectHeaders = { Host: authority };
    if (proxyUrl.username || proxyUrl.password) {
      const creds = `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`;
      connectHeaders["Proxy-Authorization"] = `Basic ${Buffer.from(creds).toString("base64")}`;
    }

    const proxyProto = proxyUrl.protocol === "https:" ? https : http;
    const connectReq = proxyProto.request({
      hostname: proxyUrl.hostname,
      port: proxyPort,
      method: "CONNECT",
      path: authority,
      headers: connectHeaders,
      timeout: 15_000,
    });

    connectReq.once("error", reject);
    connectReq.once("timeout", () => {
      connectReq.destroy(new Error("Proxy CONNECT timed out"));
    });
    connectReq.once("connect", (proxyRes, socket) => {
      if (proxyRes.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`Proxy CONNECT failed with status ${proxyRes.statusCode}`));
        return;
      }
      const tlsSocket = tls.connect({
        socket,
        servername: targetUrl.hostname,
      });
      tlsSocket.once("error", reject);
      const req = https.request({
        hostname: targetUrl.hostname,
        port: targetPort,
        path: targetUrl.pathname + targetUrl.search,
        method,
        headers,
        agent: false,
        createConnection: () => tlsSocket,
        timeout: timeoutMs,
      });
      resolve(req);
    });
    connectReq.end();
  });
}

async function createUpstreamRequest(targetUrl, method, headers, explicitProxy) {
  const proxyUrlStr = resolveOutboundProxyUrl(targetUrl, explicitProxy);
  if (proxyUrlStr && targetUrl.protocol === "https:") {
    return openTunnelRequest(targetUrl, proxyUrlStr, method, headers);
  }
  if (proxyUrlStr && targetUrl.protocol === "http:") {
    const proxyUrl = new URL(proxyUrlStr);
    const proxyPort = Number(proxyUrl.port || 80);
    return http.request({
      hostname: proxyUrl.hostname,
      port: proxyPort,
      path: targetUrl.toString(),
      method,
      headers,
      timeout: 180_000,
    });
  }
  const mod = targetUrl.protocol === "https:" ? https : http;
  return mod.request({
    hostname: targetUrl.hostname,
    port: targetUrl.port || (targetUrl.protocol === "https:" ? 443 : 80),
    path: targetUrl.pathname + targetUrl.search,
    method,
    headers,
    timeout: 180_000,
  });
}

export async function createV1InternalBridge(options = {}) {
  const {
    port = DEFAULT_BRIDGE_PORT,
    host = "127.0.0.1",
    upstream = DEFAULT_UPSTREAM_URL,
    outboundProxy = undefined,
    dataDir = undefined,
    syncConfig = true,
    configPath = undefined,
  } = options;

  const upstreamBase = new URL(String(upstream).trim().replace(/\/+$/, ""));
  const metaPath = getMetaStatePath(dataDir);
  const persistedMeta = readJsonSafe(metaPath);

  let latestMeta = {
    project: persistedMeta?.project || "aicode-consumers",
    model: persistedMeta?.model || "gemini-4-neon-xhigh",
    userAgent: persistedMeta?.userAgent || "antigravity",
    sessionId: persistedMeta?.sessionId || "-3750763034362895579",
  };
  const metaByAuth = new Map();
  const syncedModels = new Set();
  const discoveredModels = {};

  const stats = {
    passthroughCount: 0,
    repairedSideCalls: 0,
    lastRepairAt: null,
    discoveredModelsCount: 0,
  };

  let boundOrigin = `http://${host}:${port}`;

  function rememberMeta(authKey, nextMeta) {
    const merged = {
      project: nextMeta.project || latestMeta.project,
      model: nextMeta.model || latestMeta.model,
      userAgent: nextMeta.userAgent || latestMeta.userAgent,
      sessionId: nextMeta.sessionId || latestMeta.sessionId,
    };
    const changed =
      merged.project !== latestMeta.project ||
      merged.model !== latestMeta.model ||
      merged.userAgent !== latestMeta.userAgent ||
      merged.sessionId !== latestMeta.sessionId;
    latestMeta = merged;
    if (authKey) metaByAuth.set(authKey, merged);
    if (changed) writeJsonAtomic(metaPath, merged);
  }

  function maybeSyncModel(modelName, extra = {}) {
    if (!syncConfig) return;
    const key = modelName || "__extra__";
    if (modelName && syncedModels.has(modelName) && Object.keys(extra).length === 0) return;
    if (modelName) syncedModels.add(modelName);
    const extraCatalog = { ...discoveredModels, ...extra };
    if (modelName && /^gemini-/i.test(modelName) && !extraCatalog[modelName]) {
      extraCatalog[modelName] = { context: 1_048_576 };
    }
    queueMicrotask(() => {
      try {
        syncAntigravityModelsToBiliConfig({
          configPath,
          bridgeOrigins: [boundOrigin],
          upstreamOrigins: [upstreamBase.origin],
          extraModels: extraCatalog,
        });
      } catch {
        // never crash bridge on config sync
      }
    });
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = req.url || "/";
    const [urlPath] = reqUrl.split("?", 2);

    if (req.method === "GET" && urlPath === "/__bili_bridge/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          upstream: upstreamBase.origin,
          port: server.address()?.port ?? port,
          pid: process.pid,
          rememberedMeta: {
            project: latestMeta.project,
            model: latestMeta.model,
            userAgent: latestMeta.userAgent,
          },
          stats,
        })
      );
      return;
    }

    const targetUrl = new URL(reqUrl, upstreamBase);
    const authKey = hashAuth(req.headers.authorization);

    // Non-model paths: buffer inbound control-plane body before async CONNECT/TLS handshake
    if (req.method !== "POST" || !V1_MODEL_RE.test(urlPath)) {
      try {
        const reqBuf =
          req.method === "GET" || req.method === "HEAD" ? null : await readStreamBuffer(req);
        const headers = cleanRequestHeaders(req.headers, {
          host: targetUrl.host,
          ...(reqBuf ? { "content-length": String(reqBuf.length) } : {}),
        });
        const upReq = await createUpstreamRequest(targetUrl, req.method || "GET", headers, outboundProxy);
        upReq.once("error", (err) => {
          if (!res.headersSent) {
            res.writeHead(502, { "content-type": "application/json" });
          }
          res.end(JSON.stringify({ error: { message: `v1internal-bridge upstream error: ${err.message}` } }));
        });
        upReq.once("response", (upRes) => {
          const outHeaders = cleanRequestHeaders(upRes.headers);
          res.writeHead(upRes.statusCode || 502, outHeaders);

          const shouldLearnProject = urlPath.includes(":loadCodeAssist");
          const shouldLearnModels = urlPath.includes(":fetchAvailableModels");
          if (shouldLearnProject || shouldLearnModels) {
            const tapChunks = [];
            let tapBytes = 0;
            upRes.on("data", (c) => {
              res.write(c);
              if (tapBytes < 512 * 1024) {
                tapChunks.push(c);
                tapBytes += c.length;
              }
            });
            upRes.on("end", () => {
              res.end();
              if (upRes.statusCode && upRes.statusCode >= 200 && upRes.statusCode < 300) {
                try {
                  const decoded = decodeContentBuffer(
                    Buffer.concat(tapChunks),
                    upRes.headers["content-encoding"]
                  ).toString("utf8");
                  const parsed = JSON.parse(decoded);
                  if (shouldLearnProject && typeof parsed?.cloudaicompanionProject === "string") {
                    rememberMeta(authKey, { project: parsed.cloudaicompanionProject });
                  }
                  if (shouldLearnModels) {
                    const found = parseAvailableModelsPayload(parsed);
                    const keys = Object.keys(found);
                    if (keys.length > 0) {
                      Object.assign(discoveredModels, found);
                      stats.discoveredModelsCount = Object.keys(discoveredModels).length;
                      maybeSyncModel(null, found);
                    }
                  }
                } catch {
                  // ignore non-JSON discovery response
                }
              }
            });
            upRes.on("error", () => res.destroy());
          } else {
            upRes.pipe(res);
          }
        });
        if (reqBuf && reqBuf.length > 0) upReq.end(reqBuf);
        else upReq.end();
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(502, { "content-type": "application/json" });
        }
        res.end(
          JSON.stringify({
            error: { message: `v1internal-bridge error: ${err instanceof Error ? err.message : String(err)}` },
          })
        );
      }
      return;
    }

    // Model paths (/v1internal:streamGenerateContent|generateContent|countTokens)
    let rawBuf;
    try {
      rawBuf = await readStreamBuffer(req);
    } catch (err) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: err instanceof Error ? err.message : String(err) } }));
      return;
    }

    const decodedBuf = decodeContentBuffer(rawBuf, req.headers["content-encoding"]);
    let parsed = null;
    try {
      parsed = JSON.parse(decodedBuf.toString("utf8"));
    } catch {
      parsed = null;
    }

    const isEnveloped =
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      parsed.request &&
      typeof parsed.request === "object" &&
      !Array.isArray(parsed.request);

    if (isEnveloped) {
      stats.passthroughCount++;
      rememberMeta(authKey, {
        project: typeof parsed.project === "string" ? parsed.project : undefined,
        model: typeof parsed.model === "string" ? parsed.model : undefined,
        userAgent: typeof parsed.userAgent === "string" ? parsed.userAgent : undefined,
        sessionId: typeof parsed.request.sessionId === "string" ? parsed.request.sessionId : undefined,
      });
      if (typeof parsed.model === "string") {
        maybeSyncModel(parsed.model);
      }

      try {
        const headers = cleanRequestHeaders(req.headers, {
          host: targetUrl.host,
          "content-length": String(rawBuf.length),
        });
        const upReq = await createUpstreamRequest(targetUrl, "POST", headers, outboundProxy);
        upReq.once("error", (err) => {
          if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: `v1internal-bridge upstream error: ${err.message}` } }));
        });
        upReq.once("response", (upRes) => {
          const outHeaders = cleanRequestHeaders(upRes.headers);
          res.writeHead(upRes.statusCode || 502, outHeaders);
          upRes.pipe(res);
        });
        upReq.end(rawBuf);
      } catch (err) {
        if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            error: { message: `v1internal-bridge passthrough failed: ${err instanceof Error ? err.message : String(err)}` },
          })
        );
      }
      return;
    }

    const isBareGemini =
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      !parsed.request &&
      (Array.isArray(parsed.contents) || parsed.systemInstruction !== undefined);

    if (!isBareGemini) {
      // Unknown shape — forward verbatim
      stats.passthroughCount++;
      try {
        const headers = cleanRequestHeaders(req.headers, {
          host: targetUrl.host,
          "content-length": String(rawBuf.length),
        });
        const upReq = await createUpstreamRequest(targetUrl, "POST", headers, outboundProxy);
        upReq.once("error", (err) => {
          if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: `v1internal-bridge upstream error: ${err.message}` } }));
        });
        upReq.once("response", (upRes) => {
          res.writeHead(upRes.statusCode || 502, cleanRequestHeaders(upRes.headers));
          upRes.pipe(res);
        });
        upReq.end(rawBuf);
      } catch (err) {
        if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: String(err) } }));
      }
      return;
    }

    // Case B: Bare Gemini side-call (preflight summarization / acp-decide) -> wrap & unwrap!
    const activeMeta = metaByAuth.get(authKey) || latestMeta;
    const wrapped = wrapBareGeminiToV1Internal(parsed, urlPath, activeMeta);
    const wrappedBuf = Buffer.from(JSON.stringify(wrapped), "utf8");
    stats.repairedSideCalls++;
    stats.lastRepairAt = new Date().toISOString();

    try {
      const headers = cleanRequestHeaders(req.headers, {
        host: targetUrl.host,
        "content-type": "application/json",
        "content-length": String(wrappedBuf.length),
        "content-encoding": undefined,
        "accept-encoding": "identity",
      });
      const upReq = await createUpstreamRequest(targetUrl, "POST", headers, outboundProxy);
      upReq.once("error", (err) => {
        if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: `v1internal-bridge side-call error: ${err.message}` } }));
      });
      upReq.once("response", async (upRes) => {
        try {
          const respBuf = await readStreamBuffer(upRes);
          const decodedResp = decodeContentBuffer(respBuf, upRes.headers["content-encoding"]);
          const status = upRes.statusCode || 502;
          const outHeaders = cleanRequestHeaders(upRes.headers, {
            "content-encoding": undefined,
            "transfer-encoding": undefined,
          });

          if (status >= 200 && status < 300) {
            const unwrappedText = unwrapV1ResponseText(
              decodedResp.toString("utf8"),
              upRes.headers["content-type"] || "",
              reqUrl
            );
            const outBuf = Buffer.from(unwrappedText, "utf8");
            outHeaders["content-length"] = String(outBuf.length);
            res.writeHead(status, outHeaders);
            res.end(outBuf);
          } else {
            outHeaders["content-length"] = String(decodedResp.length);
            res.writeHead(status, outHeaders);
            res.end(decodedResp);
          }
        } catch (err) {
          if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: String(err) } }));
        }
      });
      upReq.end(wrappedBuf);
    } catch (err) {
      if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: { message: `v1internal-bridge side-call dispatch failed: ${err instanceof Error ? err.message : String(err)}` },
        })
      );
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.removeListener("error", reject);
      const addr = server.address();
      const actualPort = typeof addr === "object" && addr ? addr.port : port;
      boundOrigin = `http://${host}:${actualPort}`;
      resolve();
    });
  });

  return {
    server,
    origin: boundOrigin,
    port: server.address()?.port ?? port,
    stats,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}

function parseCliArgs(argv) {
  let port = DEFAULT_BRIDGE_PORT;
  let upstream = DEFAULT_UPSTREAM_URL;
  let dataDir;
  let noSync = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port" && argv[i + 1]) port = Number(argv[++i]) || DEFAULT_BRIDGE_PORT;
    else if (a === "--upstream" && argv[i + 1]) upstream = argv[++i];
    else if (a === "--data-dir" && argv[i + 1]) dataDir = argv[++i];
    else if (a === "--no-sync") noSync = true;
  }
  return { port, upstream, dataDir, syncConfig: !noSync };
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const args = parseCliArgs(process.argv.slice(2));
  const bridge = await createV1InternalBridge(args);
  process.stderr.write(
    `[v1internal-bridge] listening at ${bridge.origin} -> ${args.upstream}\n`
  );
  const stop = async () => {
    await bridge.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
