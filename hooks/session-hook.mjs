import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_LANE_PORT,
  discoverProxyOrigin,
  getManagedLogPath,
  getPluginRoot,
  parseProxyOriginFromBiliUrl,
  readWindowsUserEnv,
  resolveBiliEntrypoint,
  writeActiveSession,
} from "../server/proxy-manager.mjs";

function readStdinSafe(timeoutMs = 1500) {
  return new Promise((resolve) => {
    let buf = "";
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(buf);
    };
    const timer = setTimeout(finish, timeoutMs);
    timer.unref();

    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      buf += chunk;
    });
    process.stdin.on("end", finish);
    process.stdin.on("error", finish);
    if (process.stdin.readableEnded) finish();
  });
}

function spawnDetachedIfNeeded(port) {
  try {
    const entry = resolveBiliEntrypoint();
    const logFd = fs.openSync(getManagedLogPath(), "a");
    try {
      const child = spawn(
        entry.command,
        [...entry.prefixArgs, "--host", "127.0.0.1", "--port", String(port), "--no-auto-update"],
        {
          cwd: getPluginRoot(),
          env: { ...process.env, ACP_AUTO_UPDATE: "0" },
          detached: true,
          stdio: ["ignore", logFd, logFd],
          windowsHide: true,
          shell: process.platform === "win32" && entry.command.endsWith(".cmd"),
        }
      );
      child.unref();
    } finally {
      try { fs.closeSync(logFd); } catch {}
    }
  } catch {
    // Non-fatal in hook
  }
}

async function main() {
  const raw = await readStdinSafe();
  let payload = {};
  try {
    if (raw.trim()) payload = JSON.parse(raw);
  } catch {
    payload = {};
  }

  const hookEventName = String(payload.hookEventName || "");
  const procCloudUrl = process.env.CLOUD_CODE_URL?.trim() || "";
  const routed = procCloudUrl.includes("/bili/");

  try {
    const sessionUpdate = {
      hookEventName,
      routed,
      cloudCodeUrl: procCloudUrl || null,
    };
    if (typeof payload.conversationId === "string" && payload.conversationId.trim()) {
      sessionUpdate.conversationId = payload.conversationId.trim();
    }
    if (Array.isArray(payload.workspacePaths) && payload.workspacePaths.length > 0) {
      sessionUpdate.workspacePaths = payload.workspacePaths;
    }
    if (typeof payload.transcriptPath === "string" && payload.transcriptPath.trim()) {
      sessionUpdate.transcriptPath = payload.transcriptPath.trim();
    }
    if (typeof payload.artifactDirectoryPath === "string" && payload.artifactDirectoryPath.trim()) {
      sessionUpdate.artifactDirectoryPath = payload.artifactDirectoryPath.trim();
    }
    if (typeof payload.modelName === "string" && payload.modelName.trim()) {
      sessionUpdate.modelName = payload.modelName.trim();
    }
    if (typeof payload.cwd === "string" && payload.cwd.trim()) {
      sessionUpdate.cwd = payload.cwd.trim();
    }
    if (typeof payload.lastUserInput === "string" && payload.lastUserInput.trim()) {
      sessionUpdate.lastUserInput = payload.lastUserInput.replace(/\s+/g, " ").trim().slice(0, 160);
    }
    if (hookEventName === "Stop") {
      if (typeof payload.terminationReason === "string" && payload.terminationReason.trim()) {
        sessionUpdate.terminationReason = payload.terminationReason.trim();
      }
      if (typeof payload.fullyIdle === "boolean") {
        sessionUpdate.fullyIdle = payload.fullyIdle;
      }
      if (typeof payload.continuationActive === "boolean") {
        sessionUpdate.continuationActive = payload.continuationActive;
      }
    }
    writeActiveSession(sessionUpdate);
  } catch {
    // Never fail the agent loop because of hook telemetry write
  }

  if (hookEventName === "SessionStart" && process.env.BILI_ENABLE_LEGACY_PROXY === "1") {
    try {
      const found = await discoverProxyOrigin(350);
      if (!found.found && (routed || process.env.BILI_HOOK_AUTOSTART === "1")) {
        const targetOrigin =
          parseProxyOriginFromBiliUrl(procCloudUrl) ||
          parseProxyOriginFromBiliUrl(readWindowsUserEnv("CLOUD_CODE_URL"));
        let port = DEFAULT_LANE_PORT;
        if (targetOrigin) {
          try {
            const parsedPort = Number(new URL(targetOrigin).port);
            if (Number.isInteger(parsedPort) && parsedPort > 0) port = parsedPort;
          } catch {}
        }
        spawnDetachedIfNeeded(port);
      }
    } catch {
      // Never block SessionStart
    }
  }

  process.stdout.write("{}\n");
}

main().catch(() => {
  process.stdout.write("{}\n");
  process.exit(0);
});
