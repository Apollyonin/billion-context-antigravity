import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const rootDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");

const { detectAntigravityVersion, resolveModelContextLimits } = await import(
  pathToFileURL(path.join(rootDir, "server", "antigravity-models.mjs")).href
);
const { discoverRecentBrainSessions, resolveAllAntigravityBrainRoots } = await import(
  pathToFileURL(path.join(rootDir, "server", "transcript-fallback.mjs")).href
);

const av = detectAntigravityVersion();
const brainRoots = resolveAllAntigravityBrainRoots();
const sessions = discoverRecentBrainSessions({ limit: 10 });

const unknownModels = new Set();
let telemetryFallbackCount = 0;
for (const s of sessions) {
  if (s.model) {
    const lim = resolveModelContextLimits(s.model);
    if (lim.hostSessionWindow === null) {
      unknownModels.add(s.model);
    }
  }
  if (!s.hasOfficialTelemetry && typeof s.contextTokens === "number" && s.contextTokens > 0) {
    telemetryFallbackCount++;
  }
}

const builtinRoot = path.join(os.homedir(), ".gemini", "antigravity", "builtin", "skills");
const watchedDocs = [
  "mcp-app-development/SKILL.md",
  "agy-customizations/docs/hooks.md",
  "agy-customizations/docs/rules.md",
];
const builtinDocs = {};
for (const rel of watchedDocs) {
  const full = path.join(builtinRoot, rel);
  try {
    const st = fs.statSync(full);
    builtinDocs[rel] = st.mtime.toISOString();
  } catch {
    builtinDocs[rel] = null;
  }
}

const versionUpdated = av.status === "newer";
const needsAdaptation = versionUpdated || unknownModels.size > 0 || telemetryFallbackCount > 0;

process.stdout.write(
  JSON.stringify(
    {
      antigravityVersion: av,
      brainRoots,
      scannedSessions: sessions.length,
      unknownModels: Array.from(unknownModels),
      telemetryFallbackCount,
      builtinDocs,
      versionUpdated,
      needsAdaptation,
    },
    null,
    2
  ) + "\n"
);
