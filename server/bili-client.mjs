const DEFAULT_TIMEOUT_MS = 5000;

export class BiliClient {
  constructor(origin) {
    this.origin = String(origin || "").replace(/\/+$/, "");
  }

  setOrigin(origin) {
    this.origin = String(origin || "").replace(/\/+$/, "");
  }

  async requestJson(pathAndQuery, options = {}) {
    if (!this.origin) {
      throw new Error("billion-context proxy origin is not configured");
    }
    const { method = "GET", body, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
    const headers = {};
    let payload;
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${this.origin}${pathAndQuery}`, {
      method,
      headers,
      body: payload,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = { rawText: text };
    }
    if (!res.ok) {
      const msg = parsed?.error || parsed?.message || `HTTP ${res.status}`;
      const err = new Error(`${method} ${pathAndQuery} failed (${res.status}): ${msg}`);
      err.status = res.status;
      err.payload = parsed;
      throw err;
    }
    return parsed;
  }

  async getHealth() {
    return this.requestJson("/__bili/health", { timeoutMs: 1500 });
  }

  async getOverview() {
    return this.requestJson("/__bili/overview");
  }

  async getStats() {
    return this.requestJson("/__bili/stats");
  }

  async getSessions(query = {}) {
    const params = new URLSearchParams();
    if (query.q) params.set("q", String(query.q));
    if (query.protocol) params.set("protocol", String(query.protocol));
    if (query.client) params.set("client", String(query.client));
    if (query.state) params.set("state", String(query.state));
    if (query.page !== undefined) params.set("page", String(query.page));
    if (query.pageSize !== undefined) params.set("pageSize", String(query.pageSize));
    const qs = params.toString();
    return this.requestJson(qs ? `/__bili/sessions?${qs}` : "/__bili/sessions");
  }

  // Strictly READ-ONLY: never calls POST /__bili/plugin/tool (which would trigger
  // billion-context's #760b MCP flip and suppress wire-level tool injection).
  async getPluginStatus(conversationId = "antigravity", fallbackLatest = false) {
    const cid = (conversationId && String(conversationId).trim()) || "antigravity";
    const params = new URLSearchParams({ conversationId: cid });
    if (fallbackLatest) params.set("fallback", "latest");
    try {
      return await this.requestJson(`/__bili/plugin/status?${params.toString()}`);
    } catch (err) {
      if (err?.status === 404) {
        return { ok: false, notFound: true, error: err.payload?.error || err.message };
      }
      throw err;
    }
  }

  async resolveBiliSession(conversationId, { allowFallbackLatest = false } = {}) {
    const cid = typeof conversationId === "string" && conversationId.trim() ? conversationId.trim() : null;
    const [statsRes, sessionsRes] = await Promise.all([
      this.getStats().catch(() => null),
      this.getSessions({ page: 1, pageSize: 100 }).catch(() => null),
    ]);
    const statsSessions = Array.isArray(statsRes?.sessions) ? statsRes.sessions : [];
    const listSessions = Array.isArray(sessionsRes?.sessions) ? sessionsRes.sessions : [];

    // Merge summaries by id so we retain label, requests, contextTokens, blocks, model, etc.
    const mergedMap = new Map();
    for (const s of listSessions) {
      if (s && typeof s.id === "string") mergedMap.set(s.id, { ...s });
    }
    for (const s of statsSessions) {
      if (s && typeof s.id === "string") {
        mergedMap.set(s.id, { ...(mergedMap.get(s.id) || {}), ...s });
      }
    }
    const allSessions = Array.from(mergedMap.values());

    let pluginStatus = null;
    if (cid) {
      pluginStatus = await this.getPluginStatus(cid, false).catch(() => null);
    }

    let matched = null;
    let matchedExact = false;

    if (pluginStatus?.ok && typeof pluginStatus.sessionId === "string") {
      matched = mergedMap.get(pluginStatus.sessionId) || { id: pluginStatus.sessionId, label: cid };
      matchedExact = true;
    } else if (cid) {
      matched =
        allSessions.find((s) => s.label === cid || s.id === cid) ||
        allSessions.find((s) => typeof s.id === "string" && s.id.includes(cid)) ||
        null;
      if (matched) matchedExact = true;
    }

    if (!matched && allowFallbackLatest) {
      const sorted = allSessions
        .slice()
        .sort((a, b) => {
          const ta = a.lastSeen ? Date.parse(a.lastSeen) || 0 : 0;
          const tb = b.lastSeen ? Date.parse(b.lastSeen) || 0 : 0;
          return tb - ta;
        });
      matched = sorted[0] || null;
      if (!pluginStatus) {
        pluginStatus = await this.getPluginStatus(cid || "antigravity", true).catch(() => null);
      }
      if (!matched && pluginStatus?.ok && typeof pluginStatus.sessionId === "string") {
        matched = { id: pluginStatus.sessionId, label: pluginStatus.conversationId };
      }
    }

    return {
      biliSessionId: matched?.id || null,
      matchedExact,
      sessionSummary: matched,
      allSessions,
      pluginStatus,
    };
  }

  async getCacheReport(biliSessionId) {
    const qs = biliSessionId ? `?session=${encodeURIComponent(biliSessionId)}` : "";
    try {
      return await this.requestJson(`/__bili/cache-report${qs}`);
    } catch (err) {
      if (err?.status === 404) {
        return { reports: [], notFound: true, error: err.payload?.error || err.message };
      }
      throw err;
    }
  }

  async getSessionDetail(biliSessionId) {
    if (!biliSessionId) return null;
    try {
      return await this.requestJson(`/__bili/sessions/${encodeURIComponent(biliSessionId)}/detail`);
    } catch (err) {
      if (err?.status === 404) return null;
      throw err;
    }
  }

  async getSessionTree(biliSessionId) {
    if (!biliSessionId) return null;
    try {
      return await this.requestJson(`/__bili/sessions/${encodeURIComponent(biliSessionId)}/tree`);
    } catch (err) {
      if (err?.status === 404) return null;
      throw err;
    }
  }

  async getBlockContent(biliSessionId, blockId, view = "full") {
    const qs = new URLSearchParams({
      blockId: String(blockId),
      view: view === "one" ? "one" : "full",
    });
    return this.requestJson(
      `/__bili/sessions/${encodeURIComponent(biliSessionId)}/block-content?${qs.toString()}`
    );
  }

  async getMessage(biliSessionId, ref) {
    const qs = new URLSearchParams({ ref: String(ref) });
    return this.requestJson(
      `/__bili/sessions/${encodeURIComponent(biliSessionId)}/message?${qs.toString()}`
    );
  }

  async getConfig() {
    return this.requestJson("/__bili/config");
  }

  async updateConfig(patch) {
    const putRes = await this.requestJson("/__bili/config", {
      method: "PUT",
      body: patch,
      timeoutMs: 8000,
    });
    let reloadRes = null;
    try {
      reloadRes = await this.requestJson("/__bili/config/reload", {
        method: "POST",
        timeoutMs: 5000,
      });
    } catch (err) {
      reloadRes = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    return { updated: putRes, reloaded: reloadRes };
  }

  async getLogs(opts = {}) {
    const params = new URLSearchParams();
    if (opts.lines !== undefined) params.set("lines", String(opts.lines));
    if (opts.q) params.set("q", String(opts.q));
    if (opts.ctx !== undefined) params.set("ctx", String(opts.ctx));
    const qs = params.toString();
    return this.requestJson(qs ? `/__bili/logs?${qs}` : "/__bili/logs");
  }

  async getDiagnostics(topic) {
    const qs = topic ? `?topic=${encodeURIComponent(topic)}` : "";
    return this.requestJson(`/__bili/diagnostics${qs}`);
  }

  async searchSessionArchive(query, biliSessionId, limit = 15) {
    const needle = String(query || "").trim();
    if (!needle) return { query: "", matches: [] };
    const lower = needle.toLowerCase();
    const matches = [];

    let targetIds = [];
    if (biliSessionId) {
      targetIds = [biliSessionId];
    } else {
      const listRes = await this.getSessions({ page: 1, pageSize: 10 }).catch(() => null);
      targetIds = (listRes?.sessions || []).slice(0, 5).map((s) => s.id).filter(Boolean);
    }

    for (const sid of targetIds) {
      if (matches.length >= limit) break;
      const tree = await this.getSessionTree(sid).catch(() => null);
      const blocks = Array.isArray(tree?.blocks) ? tree.blocks : [];
      // Search newest/highest-tier or active blocks first, cap to 25 blocks per session for speed
      for (const blk of blocks.slice(0, 25)) {
        if (matches.length >= limit) break;
        const content = await this.getBlockContent(sid, blk.blockId, "full").catch(() => null);
        if (!content?.ok || typeof content.text !== "string") continue;
        const hay = content.text;
        const idx = hay.toLowerCase().indexOf(lower);
        if (idx >= 0) {
          const start = Math.max(0, idx - 140);
          const end = Math.min(hay.length, idx + needle.length + 220);
          matches.push({
            source: "bili-block",
            sessionId: sid,
            blockId: blk.blockId,
            tier: blk.tier,
            active: blk.active,
            span: blk.startRef && blk.endRef ? `${blk.startRef}–${blk.endRef}` : undefined,
            snippet: (start > 0 ? "…" : "") + hay.slice(start, end) + (end < hay.length ? "…" : ""),
          });
        }
      }
      // Fallback: search detail.handoffMd if no block snapshots matched
      if (matches.length === 0) {
        const detail = await this.getSessionDetail(sid).catch(() => null);
        const md = typeof detail?.handoffMd === "string" ? detail.handoffMd : "";
        const idx = md.toLowerCase().indexOf(lower);
        if (idx >= 0) {
          const start = Math.max(0, idx - 140);
          const end = Math.min(md.length, idx + needle.length + 220);
          matches.push({
            source: "bili-handoff",
            sessionId: sid,
            snippet: (start > 0 ? "…" : "") + md.slice(start, end) + (end < md.length ? "…" : ""),
          });
        }
      }
    }

    return { query: needle, matches };
  }
}

export function compactSessionDetail(detail) {
  if (!detail || typeof detail !== "object") return null;
  const copy = { ...detail };
  if (typeof copy.handoffMd === "string") {
    copy.handoffLength = copy.handoffMd.length;
    if (copy.handoffMd.length > 16000) {
      copy.handoffMd = copy.handoffMd.slice(0, 16000) + "\n\n…(truncated for panel payload; use acp_inspect_block or Web UI for full export)";
      copy.handoffTruncatedForMcp = true;
    }
  }
  return copy;
}
