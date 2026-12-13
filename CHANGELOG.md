# Changelog

## 0.5.0 — 2026-12-13

- **单端可靠性与防静默故障**：
  - 新增 `pc-root.json` ↔ `settings.json` 双向 `rootId` 指纹强校验，缺失/不匹配时 fail-loud 拒写，禁止静默新建空库。
  - 删除 `_ensureTree` 末尾无条件写 `settings.json`，改用 `_saveState` 重读合并 + CAS 防止多窗口互相覆写 `sessionChoices`，并记录 `lastStartedAt` 心跳与 `masterHash`。
  - `webServer` 改为可选注入（`ctx.inject(['webServer'], ...)`），脱离 Web 宿主不再阻断加载。
  - 修复 `_saveLocked` 与 `reindex` 未更新主题 `keywords` 的死代码；`audit()` 从启动移除改为首次 `status`/`search` 懒触发，并使用同主题前 60 字 bigram 倒排分桶 + 句级否定极性判断；`_pruneBackups` 仅在超限或疑似过期时才扫描 `meta.json`。
  - `_appendMasterLocked` 禁止向 `MASTER.md` 自动追加 `sensitive` 主题或条目，新增 `review_master` 审阅哈希标记。
- **Core 解耦与轻量认知变化链**：
  - 导出零 DSH 依赖 Core 入口 `lib/core.js`，提供严格 `readOnly` 模式与 `readTextRetry`（容忍 Windows `rm → rename` 短窗口）。
  - 协议升级至 `DOC_VERSION = 2`：`parseLog`/`renderLog` 保留 `raw` 透传不丢未知字段；`merge` 归档块写入 `pc:entry`，`parseArchiveLog` 兼容新旧归档日志。
  - 新增 `supersedes` / `prevSummary` / `changeReason` 字段与 `timeline` 动作：放行显式修正、自动标记旧条目 `superseded`、并在 `search`/`context({recent})`/`merge` 中过滤旧观点。
- **纯只读本地 STDIO MCP Server**：
  - 新增 `mcp/server.mjs`（零依赖、`dsh-personal-context-mcp`），提供 `list_topics / search / context / topic / timeline` 五件套。
  - 默认拒绝策略（`allowedTopics` 白名单、`exposeMaster: false`、`exposeArchive: false`、硬拦截主题与条目级 `sensitive`）。
- 从 `0.4.0`（`1412afd`）集成来的既有改进（已于 0.4.0 后期落地并纳入本版基线）：Apache-2.0 许可证、`lastError` 清理与幂等删除、一级「记录中 / 不记录中」开关、`topics` 模式索引泄漏修复与捕获降噪。

## 0.4.0 — 2026-11-17

- 主题与条目敏感度标记：`normal` / `important` / `sensitive`，默认按主题类型继承；面板显示角标，不改变注入行为。
- 备份保留策略：默认 120 份 / 180 天；过期或超量备份先生成永久二级摘要（`backups/summaries/YYYY-MM.md`），确认写入后再删除原始目录。
- 跨进程写入：`Memory/.pc.lock` 串行化 mutation，陈旧锁 30 秒回收；LOG/INDEX/MASTER/合并/删除/更新使用文件戳 CAS，冲突返回明确错误。
- 修复导出时把 `.pc.lock` 一并复制的问题。
- 25 项冒烟测试。

## 0.3.0 — 2026-11-17

- 新会话「记忆」选择器：不加载 / 摘要 / 按主题 / 最近记录，第一条消息前即可生效。
- 每会话动态系统提示段；规范化 session id；revision guard 避免并发覆盖。
- 本机 JSON 路由 `/personal-context/session`（同源 + 客户端标记）。
- 22 项冒烟测试。

## 0.2.0 — 2026-11-17

- 历史会话档案层：`archive/txt`、`catalog.jsonl`、`manifest.json`。
- `archive` 标题检索与可选 `deep` 全文检索；`archive_doc` 读取原文（30,000 字上限）。
- 面板「档案」页；通用 `scripts/import-archive.mjs` 与 seed 格式。
- 21 项冒烟测试。

## 0.1.0 — 2026-11-17

- 初始版本：分层 Markdown 记忆、自动捕获、模型工具、合并/审计/备份/恢复/导出、侧栏面板、斜杠命令、19 项测试。
