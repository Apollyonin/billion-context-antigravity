import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { syncAntigravityModelsToBiliConfig } from "../server/antigravity-models.mjs";
import { createV1InternalBridge } from "../server/v1internal-bridge.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(__dirname, "..");
const biliEntry = path.join(pluginRoot, "node_modules", "billion-context", "dist", "index.js");

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      s.close(() => resolve(port));
    });
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function buildOver200kConversation(conversationId, turns = 34, charsPerTurn = 13500) {
  const contents = [];
  for (let i = 0; i < turns; i++) {
    const topic = `segment-${i}-detail-${"x".repeat(charsPerTurn)}`;
    contents.push({ role: "user", parts: [{ text: `User turn ${i}: analyze ${topic}` }] });
    contents.push({ role: "model", parts: [{ text: `Model turn ${i}: analyzed ${topic}` }] });
  }
  return {
    project: "aicode-consumers",
    requestId: `agent/${conversationId}-req`,
    model: "gemini-4-neon-xhigh",
    userAgent: "antigravity",
    requestType: "agent",
    request: {
      systemInstruction: {
        role: "user",
        parts: [
          {
            text: `You are Antigravity.\n<user_information>\nConversation ID: ${conversationId}\n</user_information>`,
          },
        ],
      },
      contents,
      tools: [
        {
          functionDeclarations: [
            {
              name: "read_file",
              description: "Read a file from disk",
              parameters: { type: "OBJECT", properties: { Path: { type: "STRING" } } },
            },
          ],
        },
      ],
      generationConfig: {
        maxOutputTokens: 262144,
        temperature: 0.2,
      },
      sessionId: "-3750763034362895579",
    },
  };
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bili-v1-test-"));
const xdgConfig = path.join(tmpRoot, "xdg-config");
const xdgData = path.join(tmpRoot, "xdg-data");
const xdgState = path.join(tmpRoot, "xdg-state");
const xdgCache = path.join(tmpRoot, "xdg-cache");
const bridgeData = path.join(tmpRoot, "bridge-data");
for (const d of [xdgConfig, xdgData, xdgState, xdgCache, bridgeData]) {
  fs.mkdirSync(d, { recursive: true });
}
const testConfigPath = path.join(xdgConfig, "billion-context", "billion-context.json");
fs.mkdirSync(path.dirname(testConfigPath), { recursive: true });
fs.writeFileSync(testConfigPath, JSON.stringify({ providers: {} }, null, 2), "utf8");

let mockServer;
let bridge;
let biliChild;

try {
  // 1. Start strict mock CloudCode v1internal upstream
  const observedMainRequests = [];
  let rejectedBareCalls = 0;

  mockServer = http.createServer(async (req, res) => {
    const bodyText = await readBody(req);
    let parsed = null;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: 400, message: "Malformed JSON" } }));
      return;
    }

    const isEnvelope =
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.project === "string" &&
      typeof parsed.model === "string" &&
      parsed.request &&
      typeof parsed.request === "object" &&
      !Array.isArray(parsed.request) &&
      Array.isArray(parsed.request.contents);

    if (!isEnvelope) {
      rejectedBareCalls++;
      res.writeHead(400, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            code: 400,
            message:
              'Invalid JSON payload received. Unknown name "contents": Cannot find field.\nInvalid JSON payload received. Unknown name "systemInstruction": Cannot find field.',
            status: "INVALID_ARGUMENT",
          },
        })
      );
      return;
    }

    const isSideSummary =
      (typeof parsed.requestId === "string" && parsed.requestId.startsWith("bili-side/")) ||
      (parsed.request.contents.length <= 12 &&
        /summar|compress|fold|compact/i.test(
          JSON.stringify(parsed.request.systemInstruction || "") +
            JSON.stringify(parsed.request.contents?.[0] || "")
        ));

    if (isSideSummary) {
      const summaryText =
        "### Compressed Segment Summary\n" +
        "- User and model iteratively analyzed segments in the workspace.\n" +
        "- Key artifacts, identifiers, and conclusions remain preserved for downstream turns.\n" +
        "- Context safely folded without loss of essential constraints or file references.";
      const chunk = {
        response: {
          candidates: [
            {
              content: { role: "model", parts: [{ text: summaryText }] },
              finishReason: "STOP",
            },
          ],
          usageMetadata: { promptTokenCount: 1500, candidatesTokenCount: 45, totalTokenCount: 1545 },
          modelVersion: parsed.model,
        },
        traceId: "mock-side-trace",
        metadata: {},
      };
      if ((req.url || "").includes("streamGenerateContent")) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(`data: ${JSON.stringify(chunk)}\n\n`);
      } else {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(chunk));
      }
      return;
    }

    observedMainRequests.push({
      model: parsed.model,
      contentsCount: parsed.request.contents.length,
      maxOutputTokens: parsed.request.generationConfig?.maxOutputTokens,
    });

    const mainChunk = {
      response: {
        candidates: [
          {
            content: { role: "model", parts: [{ text: "Mock CloudCode OK" }] },
            finishReason: "STOP",
          },
        ],
        usageMetadata: {
          promptTokenCount: 48000,
          cachedContentTokenCount: 40000,
          candidatesTokenCount: 12,
          totalTokenCount: 48012,
        },
        modelVersion: parsed.model,
      },
      traceId: "mock-main-trace",
      metadata: {},
    };
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify(mainChunk)}\n\n`);
  });

  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const mockPort = mockServer.address().port;
  const mockOrigin = `http://127.0.0.1:${mockPort}`;

  // 2. Start v1internal-bridge pointing to strict mock upstream
  bridge = await createV1InternalBridge({
    port: 0,
    upstream: mockOrigin,
    dataDir: bridgeData,
    syncConfig: false,
  });

  // 3. Start isolated billion-context@0.1.216 test proxy
  const biliPort = await getFreePort();
  const biliOrigin = `http://127.0.0.1:${biliPort}`;
  const biliLogOut = path.join(tmpRoot, "bili.out.log");
  const biliLogErr = path.join(tmpRoot, "bili.err.log");
  const outFd = fs.openSync(biliLogOut, "a");
  const errFd = fs.openSync(biliLogErr, "a");

  biliChild = spawn(
    process.execPath,
    [biliEntry, "--host", "127.0.0.1", "--port", String(biliPort), "--no-auto-update", "--config", testConfigPath],
    {
      cwd: pluginRoot,
      env: {
        ...process.env,
        ACP_AUTO_UPDATE: "0",
        BILI_CONFIG_FILE: testConfigPath,
        XDG_CONFIG_HOME: xdgConfig,
        XDG_DATA_HOME: xdgData,
        XDG_STATE_HOME: xdgState,
        XDG_CACHE_HOME: xdgCache,
        BILI_SESSIONS_DIR: path.join(xdgData, "billion-context", "sessions"),
      },
      stdio: ["ignore", outFd, errFd],
      windowsHide: true,
    }
  );
  fs.closeSync(outFd);
  fs.closeSync(errFd);

  // Wait for isolated proxy health
  const deadline = Date.now() + 12_000;
  let healthy = false;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${biliOrigin}/__bili/health`, { signal: AbortSignal.timeout(500) });
      if (r.ok) {
        const j = await r.json();
        if (j.ok === true) {
          healthy = true;
          break;
        }
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.ok(healthy, "Isolated billion-context test proxy failed to become healthy");

  // --- Test A: Verify end-to-end preflight compression via bridge + bare-call 400 vs bridge repair ---
  console.log("[v1-test] A. Verifying strict upstream rejects bare preflight calls (400) and bridge repairs them (200)...");
  const cidSeed = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const bodyB = buildOver200kConversation(cidSeed);
  const resB = await fetch(`${biliOrigin}/bili/${bridge.origin}/v1internal:streamGenerateContent?alt=sse`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer test-token-b" },
    body: JSON.stringify(bodyB),
  });
  const textB = await resB.text();
  assert.equal(resB.status, 200, `Expected 200 via bridge, got ${resB.status}: ${textB}`);
  assert.ok(textB.includes("Mock CloudCode OK"), `Expected CloudCode SSE payload back, got: ${textB.slice(0, 300)}`);
  assert.ok(observedMainRequests.length >= 1, "Expected forwarded main request after preflight fold");
  assert.ok(
    observedMainRequests[0].contentsCount < bodyB.request.contents.length,
    `Expected preflight fold to shrink contents count (${observedMainRequests[0].contentsCount} < ${bodyB.request.contents.length})`
  );

  // Send a bare unwrapped Gemini side-call directly to strict mock upstream (must reject with 400) vs through bridge (must repair to 200)
  const bareSideCall = {
    contents: [{ role: "user", parts: [{ text: "Please summarize this segment." }] }],
    systemInstruction: { parts: [{ text: "Summarize concisely." }] },
  };
  const directBareRes = await fetch(`${mockOrigin}/v1internal:streamGenerateContent?alt=sse`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(bareSideCall),
  });
  const directBareText = await directBareRes.text();
  assert.equal(directBareRes.status, 400, `Expected strict mock upstream to reject bare call with 400, got ${directBareRes.status}`);
  assert.ok(directBareText.includes('Unknown name \\"contents\\"'), `Expected Unknown name "contents", got: ${directBareText}`);
  assert.ok(rejectedBareCalls >= 1, "Strict mock upstream should have rejected bare call");

  const bridgeBareRes = await fetch(`${bridge.origin}/v1internal:streamGenerateContent?alt=sse`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(bareSideCall),
  });
  const bridgeBareText = await bridgeBareRes.text();
  assert.equal(bridgeBareRes.status, 200, `Expected bridge to repair bare call to 200, got ${bridgeBareRes.status}: ${bridgeBareText}`);
  assert.ok(bridge.stats.repairedSideCalls >= 1, `Expected repairedSideCalls >= 1, got ${bridge.stats.repairedSideCalls}`);
  console.log(
    `[v1-test]    Verified cleanly (rejectedBareCalls=${rejectedBareCalls}, repairedSideCalls=${bridge.stats.repairedSideCalls}, contents shrunk ${bodyB.request.contents.length} -> ${observedMainRequests[0].contentsCount})`
  );

  // --- Test C: Prove 1M model window declaration prevents 200K fallback & 262K clamp ---
  console.log("[v1-test] C. Verifying 1M Gemini 4 model window config prevents premature 200K fallback...");
  const syncRes = syncAntigravityModelsToBiliConfig({
    configPath: testConfigPath,
    bridgeOrigins: [bridge.origin],
    upstreamOrigins: [mockOrigin],
  });
  assert.equal(syncRes.changed, true);
  const reloadRes = await fetch(`${biliOrigin}/__bili/config/reload`, { method: "POST" });
  assert.equal(reloadRes.ok, true, "Config reload failed");

  const repairedBeforeC = bridge.stats.repairedSideCalls;
  const mainCountBeforeC = observedMainRequests.length;
  const cidC = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const bodyC = buildOver200kConversation(cidC);
  const resC = await fetch(`${biliOrigin}/bili/${bridge.origin}/v1internal:streamGenerateContent?alt=sse`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer test-token-c" },
    body: JSON.stringify(bodyC),
  });
  const textC = await resC.text();
  assert.equal(resC.status, 200, `Expected 200 on 1M window, got ${resC.status}: ${textC}`);
  assert.equal(bridge.stats.repairedSideCalls, repairedBeforeC, "1M window should NOT trigger over-window preflight at ~220K tokens");
  assert.equal(observedMainRequests.length, mainCountBeforeC + 1);
  assert.equal(
    observedMainRequests[mainCountBeforeC].maxOutputTokens,
    262144,
    `Expected maxOutputTokens=262144 preserved under 1M window, got ${observedMainRequests[mainCountBeforeC].maxOutputTokens}`
  );
  console.log("[v1-test]    1M window verified (no premature preflight, maxOutputTokens=262144 preserved)!");
  console.log("[v1-test] ALL V1INTERNAL PREFLIGHT & WINDOW TESTS PASSED");
} finally {
  if (biliChild && biliChild.pid) {
    try { biliChild.kill("SIGTERM"); } catch {}
    await new Promise((r) => setTimeout(r, 300));
    try { biliChild.kill("SIGKILL"); } catch {}
  }
  if (bridge) {
    await bridge.close().catch(() => {});
  }
  if (mockServer) {
    await new Promise((resolve) => mockServer.close(() => resolve()));
  }
  await new Promise((r) => setTimeout(r, 250));
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
