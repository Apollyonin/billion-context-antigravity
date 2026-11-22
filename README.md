# Billion Context for Antigravity

> **声明 / Notice**：本项目仅为在开源项目 [`ranxianglei/billion-context`](https://github.com/ranxianglei/billion-context) 原有基础上，**使用 AI 移植适配至 Google Antigravity** 的衍生插件，并**新增了类 Fork 会话延续功能**（普通/极致交接 · 开新会话）。

---

## 核心特性

### 1. 官方直连 · 零代理安全模式（默认）
- **无代理、无环境篡改**：默认运行在 **Official Safe Mode**（`BILI_ENABLE_LEGACY_PROXY !== "1"`），不会自动拉起本地 MITM 代理，也不会修改 `CLOUD_CODE_URL`，确保 Antigravity 通过官方原生通道直连 Google 上游。
- **官方遥测上下文占用**：通过 Antigravity 官方 `transcript.jsonl`（读取 `PLANNER_RESPONSE` token 用量与 `CHECKPOINT` 压缩边界）及 `hooks.json`（`SessionStart`、`PreInvocation`、`PostInvocation`、`Stop` -> `hooks/session-hook.mjs`）精确监控会话上下文占用率。
- **双端交互面板**：提供原生 MCP App 界面（`ui://billion-context/dashboard.html`），集成于 Antigravity 右侧辅助面板（`aux_pane`）与左侧全局边栏，支持查看 `/acp` 状态、`/acp-cache` 统计、历史归档搜索与安全操作台。

### 2. 新增：类 Fork 会话延续功能（Fresh Session Handoff）
- 针对上下文接近上限但希望保留关键成果继续推进的场景，右侧面板提供 **「普通交接 · 开新会话」** 与 **「极致交接 · 开新会话」** 按钮：
  - 通过 `server/transcript-fallback.mjs` 中的 `buildTranscriptHandoff` 从当前会话 `transcript.jsonl` 蒸馏结构化上下文摘要（`normal` / `extreme` 两档粒度）；
  - 通过 `server/mcp-server.mjs` 暴露的 `app_prepare_handoff` 与官方 MCP Apps SDK `app.sendMessage`（`_meta: { "com.google.antigravity/message": { target: "new" } }`），**一键开启干净的新官方会话并注入交接上下文**，实现类似 Fork 的无缝接力工作流。

### 3. 原地原生 `/compact` 压缩辅助
- 侧边栏提供 **「普通压缩 (/compact)」** 与 **「极致压缩 (/compact)」** 按钮（底层调用 `app_prepare_compress`）：
  - 一键生成并复制对应的 `/compact ...` 定制指令到剪贴板，同时在面板内显示自动全选的兜底文本框（`#bc-compact-preview`）；
  - 由于 Antigravity 插件权限边界无法静默代发斜杠命令，用户只需在对话输入框中 `Ctrl+V` 粘贴并按回车，即可触发 Antigravity 原生上下文压缩。

### 4. 遗留代理适配代码说明
- 仓库中保留了 `server/v1internal-bridge.mjs`、`server/proxy-manager.mjs`、`server/antigravity-models.mjs` 与 `scripts/*.ps1`，**默认处于关闭状态**，仅在用户显式设置 `BILI_ENABLE_LEGACY_PROXY=1` 时才会启用本地代理/桥接路径。

---

## 目录结构

| 路径 | 职责 |
|---|---|
| `hooks/session-hook.mjs` | 生命周期钩子，绑定当前会话 `conversationId` 与 `transcriptPath` |
| `server/mcp-server.mjs` | MCP Server 与安全模式控制（`acp_status`、`acp_cache`、`acp_sessions`、`acp_inspect_block`、`acp_proxy_control`、`app_prepare_compress`、`app_prepare_handoff`） |
| `server/transcript-fallback.mjs` | 官方 `transcript.jsonl` 遥测解析与 `buildTranscriptHandoff` 交接生成器 |
| `ui/src/app.ts` / `ui/dist/dashboard.html` | 侧边面板交互前端与打包产物 |
| `skills/` | `/acp`、`/acp-cache`、`/bili-setup` 技能定义 |
| `rules/AGENTS.md` | 官方零代理安全模式行为约束 |
| `tests/` | 冒烟测试（`smoke-test.mjs`）与 `v1internal` 预检测试（`v1internal-preflight.test.mjs`） |

---

## 安装与验证

1. 将仓库克隆至 Antigravity 插件目录：
   - **Windows**：`%USERPROFILE%\.gemini\config\plugins\billion-context`
   - **macOS / Linux**：`~/.gemini/config/plugins/billion-context`
2. 安装依赖并运行验证测试：
   ```bash
   cd ~/.gemini/config/plugins/billion-context
   npm install
   npm test
   ```
   如需重新构建前端面板产物：
   ```bash
   npm run build:ui
   ```
3. 在 Antigravity 的 **Plugins Manager** 中启用 `billion-context`（或重启 Antigravity），即可在右侧辅助面板看到 **Billion Context**。

---

## 致谢与许可（Attribution & License）

- 本项目核心上下文压缩思想、分层块概念、CloudCode `v1internal` 协议适配与缓存账本引擎基于开源项目 **[`ranxianglei/billion-context`](https://github.com/ranxianglei/billion-context)**（及 `acp-kernel`），**在此基础上使用 AI 完成针对 Google Antigravity 的移植与类 Fork 会话延续扩展**。
- 遵循原项目 **MIT License + 附加产品出处标注条款（Additional Term — Attribution on Product Surfaces）**，详见 [`LICENSE`](./LICENSE)。
