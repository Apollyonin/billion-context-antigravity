import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(__dirname, "..");

const { analyzeLocalTranscript, buildTranscriptHandoff, resolveAllAntigravityBrainRoots } = await import(
  pathToFileURL(path.join(pluginRoot, "server", "transcript-fallback.mjs")).href
);
const { detectAntigravityVersion } = await import(
  pathToFileURL(path.join(pluginRoot, "server", "antigravity-models.mjs")).href
);

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bili-agy-test-"));
const tmpData = path.join(tmpRoot, "plugin-data");
const tmpXdgData = path.join(tmpRoot, "xdg-data");
const tmpXdgConfig = path.join(tmpRoot, "xdg-config");
const tmpXdgState = path.join(tmpRoot, "xdg-state");
const tmpXdgCache = path.join(tmpRoot, "xdg-cache");
for (const d of [tmpData, tmpXdgData, tmpXdgConfig, tmpXdgState, tmpXdgCache]) {
  fs.mkdirSync(d, { recursive: true });
}

const sampleTranscript = path.join(tmpRoot, "transcript.jsonl");
fs.writeFileSync(
  sampleTranscript,
  [
    JSON.stringify({
      step_index: 0,
      type: "USER_INPUT",
      created_at: "2026-11-22T02:00:00Z",
      content: "Please analyze the billion-context test token marker ALPHA_BETA_GAMMA in src/demo.ts.",
    }),
    JSON.stringify({
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: "2026-11-22T02:00:02Z",
      thinking: "Checking local transcript fallback search.",
      content: "Found ALPHA_BETA_GAMMA in src/demo.ts and verified the test pass.",
    }),
  ].join("\n") + "\n",
  "utf8"
);

try {
  // 1. Check UI bundle & CSP hygiene
  console.log("[test] 1. Checking UI bundle & CSP...");
  const uiPath = path.join(pluginRoot, "ui", "dist", "dashboard.html");
  assert.ok(fs.existsSync(uiPath), "dashboard.html must exist");
  const html = fs.readFileSync(uiPath, "utf8");
  const htmlBytes = Buffer.byteLength(html, "utf8");
  assert.ok(htmlBytes > 1024 && htmlBytes < 10 * 1024 * 1024, `Unexpected HTML size: ${htmlBytes}`);
  assert.ok(!/<script[^>]+src=["']https?:/i.test(html), "External <script src> forbidden by CSP");
  assert.ok(!/<link[^>]+href=["']https?:/i.test(html), "External <link href> forbidden by CSP");
  assert.ok(html.includes("bc-compress-dock"), "Missing sticky compression dock styles/markup");
  assert.ok(html.includes("普通压缩") && html.includes("极致压缩"), "Missing normal/extreme compress button labels");
  assert.ok(html.includes("官方直连") && html.includes("开新会话"), "Missing official safe mode or handoff labels");
  console.log(`[test]    OK (${(htmlBytes / 1024).toFixed(1)} KiB)`);

  // 2. Check hooks/session-hook.mjs
  console.log("[test] 2. Testing hooks/session-hook.mjs...");
  const testConvId = "11111111-2222-4333-8444-555555555555";
  const hookEnv = {
    ...process.env,
    PLUGIN_ROOT: pluginRoot,
    PLUGIN_DATA: tmpData,
    BILI_PLUGIN_ROOT: pluginRoot,
    BILI_PLUGIN_DATA: tmpData,
  };
  for (const ev of ["SessionStart", "PreInvocation", "PostInvocation", "Stop"]) {
    const start = Date.now();
    const res = spawnSync(process.execPath, [path.join(pluginRoot, "hooks", "session-hook.mjs")], {
      cwd: pluginRoot,
      env: hookEnv,
      input: JSON.stringify(
        ev === "Stop"
          ? {
              conversationId: testConvId,
              hookEventName: ev,
              terminationReason: "NO_TOOL_CALL",
              fullyIdle: true,
              continuationActive: false,
            }
          : {
              conversationId: testConvId,
              workspacePaths: [pluginRoot],
              transcriptPath: sampleTranscript,
              modelName: "gemini-4-neon-xhigh",
              lastUserInput: "Analyze ALPHA_BETA_GAMMA",
              hookEventName: ev,
              cwd: pluginRoot,
            }
      ),
      encoding: "utf8",
      timeout: 5000,
    });
    const elapsed = Date.now() - start;
    assert.equal(res.status, 0, `${ev} exited with ${res.status}: ${res.stderr}`);
    assert.ok(elapsed < 5000, `${ev} took too long: ${elapsed}ms`);
    const outObj = JSON.parse(res.stdout.trim());
    assert.deepEqual(outObj, {}, `${ev} must output {}`);
    console.log(`[test]    ${ev} OK (${elapsed}ms)`);
  }
  const activeSession = JSON.parse(fs.readFileSync(path.join(tmpData, "active-session.json"), "utf8"));
  assert.equal(activeSession.current.conversationId, testConvId);
  // Stop omitted transcriptPath & modelName; ensure earlier hook fields were NOT clobbered
  assert.equal(activeSession.current.transcriptPath, sampleTranscript);
  assert.equal(activeSession.current.modelName, "gemini-4-neon-xhigh");
  assert.equal(activeSession.current.terminationReason, "NO_TOOL_CALL");
  assert.equal(activeSession.current.fullyIdle, true);
  assert.equal(activeSession.current.continuationActive, false);
  assert.equal(activeSession.current.lastUserInput, "Analyze ALPHA_BETA_GAMMA");

  // 2b. Verify official PLANNER_RESPONSE token telemetry & CHECKPOINT compaction handling
  console.log("[test] 2b. Testing official transcript telemetry & CHECKPOINT boundary...");
  const officialDir = path.join(tmpRoot, "official-logs");
  fs.mkdirSync(officialDir, { recursive: true });
  const officialTranscript = path.join(officialDir, "transcript.jsonl");
  const officialFull = path.join(officialDir, "transcript_full.jsonl");
  fs.writeFileSync(
    officialTranscript,
    [
      JSON.stringify({
        step_index: 0,
        type: "USER_INPUT",
        created_at: "2026-11-22T02:00:00Z",
        content: "<USER_REQUEST>\nInitial prompt before checkpoint\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-04T02:00:00-05:00.\n</ADDITIONAL_METADATA>",
      }),
      JSON.stringify({
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-22T02:00:05Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 100000,
        cache_read_tokens: 300000,
        output_tokens: 1500,
        content: "Large pre-compaction reply ".repeat(40),
      }),
      JSON.stringify({
        step_index: 2,
        type: "CHECKPOINT",
        created_at: "2026-11-22T02:01:00Z",
        content: "<CONTEXT_SUMMARY>Compacted summary</CONTEXT_SUMMARY>",
      }),
      JSON.stringify({
        step_index: 3,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-22T02:01:10Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 12000,
        cache_read_tokens: 244000,
        output_tokens: 900,
        content: "Post-compaction turn",
      }),
    ].join("\n") + "\n",
    "utf8"
  );
  // Hook points to transcript_full.jsonl; analyzer should prefer sibling transcript.jsonl cleanly
  fs.writeFileSync(officialFull, "{\"step_index\":0,\"type\":\"USER_INPUT\"}\n", "utf8");
  const officialStats = analyzeLocalTranscript(officialFull);
  assert.equal(officialStats.telemetrySource, "transcript-api-usage");
  assert.equal(officialStats.hasOfficialTelemetry, true);
  assert.equal(officialStats.model, "gemini-4-neon-xhigh");
  assert.equal(officialStats.contextTokens, 256000);
  assert.equal(officialStats.contextWindow, 512000);
  assert.equal(officialStats.apiContextWindow, 1048576);
  assert.equal(officialStats.usedPct, 50);
  assert.equal(officialStats.compactions, 1);
  assert.equal(officialStats.latestCacheHitPct, Number(((244000 / 256000) * 100).toFixed(1)));
  assert.equal(officialStats.title, "Initial prompt before checkpoint");
  // Pre-checkpoint step 1 must NOT inflate post-checkpoint text breakdown
  assert.ok(officialStats.breakdown.textTokens < 50, "Pre-checkpoint content should be excluded from active breakdown");

  const hoNormal = buildTranscriptHandoff(officialFull, { mode: "normal", lang: "zh", conversationId: testConvId });
  const hoExtreme = buildTranscriptHandoff(officialFull, { mode: "extreme", lang: "zh", conversationId: testConvId });
  assert.equal(hoNormal.ok, true);
  assert.equal(hoExtreme.ok, true);
  assert.ok(hoNormal.prompt.includes("Post-compaction turn"));
  assert.ok(!hoNormal.prompt.includes("<ADDITIONAL_METADATA>"));
  assert.ok(hoExtreme.prompt.length <= hoNormal.prompt.length);
  const av = detectAntigravityVersion();
  assert.equal(av.testedVersion, "44.9.1");
  assert.ok(Array.isArray(resolveAllAntigravityBrainRoots(tmpData)));
  console.log("[test]    Official transcript telemetry & handoff builder OK!");

  // 3. Check MCP server over stdio JSON-RPC
  console.log("[test] 3. Testing server/mcp-server.mjs via MCP SDK Client...");
  const client = new Client({ name: "smoke-test", version: "1.0.0" }, { capabilities: {} });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(pluginRoot, "server", "mcp-server.mjs")],
    cwd: pluginRoot,
    env: {
      ...process.env,
      BILI_PLUGIN_ROOT: pluginRoot,
      BILI_PLUGIN_DATA: tmpData,
      XDG_DATA_HOME: tmpXdgData,
      XDG_CONFIG_HOME: tmpXdgConfig,
      XDG_STATE_HOME: tmpXdgState,
      XDG_CACHE_HOME: tmpXdgCache,
    },
  });

  await client.connect(transport);
  try {
    const caps = client.getServerCapabilities();
    assert.ok(caps?.tools, "Server must advertise tools capability");
    assert.ok(caps?.resources, "Server must advertise resources capability");

    const toolsRes = await client.listTools();
    const toolNames = toolsRes.tools.map((t) => t.name);
    for (const expected of [
      "open_context_panel",
      "acp_status",
      "acp_cache",
      "acp_sessions",
      "acp_inspect_block",
      "acp_search_archive",
      "acp_proxy_control",
      "app_fetch_dashboard",
      "app_fetch_session",
      "app_fetch_block",
      "app_fetch_logs",
      "app_save_config",
      "app_proxy_action",
      "app_prepare_compress",
      "app_prepare_handoff",
    ]) {
      assert.ok(toolNames.includes(expected), `Missing tool: ${expected}`);
    }

    const panelTool = toolsRes.tools.find((t) => t.name === "open_context_panel");
    assert.equal(panelTool._meta?.ui?.resourceUri, "ui://billion-context/dashboard.html");
    const entrypoints = panelTool._meta?.["com.google.antigravity/ui"]?.entrypoints || [];
    assert.ok(entrypoints.some((e) => e.type === "aux_pane"), "Missing aux_pane entrypoint");
    assert.ok(entrypoints.some((e) => e.type === "global"), "Missing global entrypoint");

    for (const appTool of toolsRes.tools.filter((t) => t.name.startsWith("app_"))) {
      assert.deepEqual(appTool._meta?.ui?.visibility, ["app"], `${appTool.name} must be app-only`);
    }

    const resList = await client.listResources();
    assert.ok(resList.resources.some((r) => r.uri === "ui://billion-context/dashboard.html"));
    const readRes = await client.readResource({ uri: "ui://billion-context/dashboard.html" });
    assert.equal(readRes.contents[0].mimeType, "text/html;profile=mcp-app");
    assert.ok(readRes.contents[0].text.includes("<div id=\"root\"></div>"));

    // Exercise tools in default Official Safe Mode (Zero Proxy)
    const panelOut = await client.callTool({ name: "open_context_panel", arguments: {} });
    assert.ok(!panelOut.isError, "open_context_panel failed");
    assert.equal(panelOut.structuredContent.officialSafeMode, true, "Must default to Official Safe Mode");
    assert.equal(panelOut.structuredContent.proxyReachable, false, "Proxy must remain disabled in Official Safe Mode");
    assert.equal(panelOut.structuredContent.matchedExact, false);
    assert.equal(panelOut.structuredContent.sessionDetail, null);
    assert.equal(panelOut.structuredContent.conversationId, testConvId);
    assert.equal(panelOut.structuredContent.activeContext?.model, "gemini-4-neon-xhigh");
    assert.equal(panelOut.structuredContent.activeContext?.contextWindow, 512000);

    const statusOut = await client.callTool({ name: "acp_status", arguments: {} });
    assert.ok(!statusOut.isError, "acp_status failed");
    assert.equal(statusOut.structuredContent.conversationId, testConvId);
    assert.ok(statusOut.content[0].text.includes("OFFICIAL DIRECT MODE"));
    assert.ok(statusOut.content[0].text.includes("LOCAL TRANSCRIPT ESTIMATE"));

    const cacheOut = await client.callTool({ name: "acp_cache", arguments: {} });
    assert.ok(!cacheOut.isError, "acp_cache failed");
    assert.equal(cacheOut.structuredContent.officialSafeMode, true);

    const sessOut = await client.callTool({ name: "acp_sessions", arguments: {} });
    assert.ok(!sessOut.isError, "acp_sessions failed");
    assert.equal(sessOut.structuredContent.officialSafeMode, true);

    const searchOut = await client.callTool({
      name: "acp_search_archive",
      arguments: { query: "ALPHA_BETA_GAMMA" },
    });
    assert.ok(!searchOut.isError, "acp_search_archive failed");
    assert.ok(searchOut.structuredContent.localMatchCount >= 1, "Expected match in sample transcript");

    const docOut = await client.callTool({
      name: "acp_proxy_control",
      arguments: { action: "doctor" },
    });
    assert.ok(!docOut.isError, "acp_proxy_control doctor failed");
    assert.equal(docOut.structuredContent.officialSafeMode, true);
    assert.equal(docOut.structuredContent.diagnostics.proxy.reachable, false);

    const dashOut = await client.callTool({ name: "app_fetch_dashboard", arguments: {} });
    assert.ok(!dashOut.isError, "app_fetch_dashboard failed");
    assert.equal(dashOut.structuredContent.officialSafeMode, true);
    assert.equal(dashOut.structuredContent.proxyReachable, false);

    const prepNormal = await client.callTool({
      name: "app_prepare_compress",
      arguments: { mode: "normal", lang: "zh" },
    });
    assert.ok(!prepNormal.isError, "app_prepare_compress normal failed");
    assert.equal(prepNormal.structuredContent.mode, "normal");
    assert.equal(prepNormal.structuredContent.action, "copy-compact");
    assert.ok(prepNormal.structuredContent.prompt.startsWith("/compact "));

    const prepExtreme = await client.callTool({
      name: "app_prepare_compress",
      arguments: { mode: "extreme", lang: "zh" },
    });
    assert.ok(!prepExtreme.isError, "app_prepare_compress extreme failed");
    assert.equal(prepExtreme.structuredContent.mode, "extreme");
    assert.equal(prepExtreme.structuredContent.action, "copy-compact");
    assert.ok(prepExtreme.structuredContent.prompt.startsWith("/compact "));
    assert.notEqual(prepExtreme.structuredContent.prompt, prepNormal.structuredContent.prompt);

    const handoffNormal = await client.callTool({
      name: "app_prepare_handoff",
      arguments: { mode: "normal", lang: "zh" },
    });
    assert.ok(!handoffNormal.isError, "app_prepare_handoff normal failed");
    assert.equal(handoffNormal.structuredContent.ok, true);
    assert.ok(handoffNormal.structuredContent.prompt.includes("ALPHA_BETA_GAMMA"));
    assert.ok(handoffNormal.structuredContent.prompt.includes("src/demo.ts"));

    const handoffExtreme = await client.callTool({
      name: "app_prepare_handoff",
      arguments: { mode: "extreme", lang: "zh" },
    });
    assert.ok(!handoffExtreme.isError, "app_prepare_handoff extreme failed");
    assert.equal(handoffExtreme.structuredContent.ok, true);
    assert.ok(handoffExtreme.structuredContent.prompt.length <= handoffNormal.structuredContent.prompt.length);

    console.log("[test]    All MCP tools & UI resources verified OK!");
  } finally {
    await transport.close();
  }
} finally {
  // Best-effort cleanup of temp directory
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
console.log("[test] ALL SMOKE TESTS PASSED");
