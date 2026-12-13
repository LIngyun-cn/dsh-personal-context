# Security

## 设计边界

`dsh-personal-context` 提供两个运行面，安全边界明确区分：

1. **DSH 本地 Host 插件面**（单用户、本机运行）：
   - 记忆、备份、导出都是**未加密的普通文件**，默认位于 `~/.dsh/personal-context/`。
   - 插件不主动联网，也不调用模型 API。
   - 新会话选择器使用本机 JSON 路由（仅当宿主挂载 `webServer` 时激活）；路由只做同源校验和客户端标记，**不是认证机制**。
   - 在 DSH 本机上下文内，敏感度标记默认只影响展示、不从普通检索与历史注入中隔离；**但 `_appendMasterLocked` 会禁止将 `sensitive` 主题或条目自动追加进 `MASTER.md`**。
2. **只读 MCP Server 面**（`mcp/server.mjs`，面向跨客户端接入）：
   - 强制以 Core `readOnly: true` 模式运行，绝不修改任何磁盘状态或触发自愈建库。
   - **默认拒绝（Deny-by-Default）**：未显式配置 `allowedTopics` 白名单时返回空/拒绝访问；即使配置了白名单，除非显式设 `allowSensitive: true`，否则一律拦截主题级和条目级（含读时继承）`sensitive` 数据。
   - `MASTER.md` 与 `archive`（640 份历史会话档案）默认关闭暴露（`exposeMaster: false`、`exposeArchive: false`），且禁止自动将新敏感事实追加进 `MASTER.md`；当 `MASTER.md` 相对上次人工审阅哈希发生变化时，`list_topics` / `status` 会主动告警提示重审。

不要把本插件直接暴露在公网，也不要在多用户共享账户/主机上把它当作文件系统级访问控制。

## 报告问题

如果发现路径穿越、任意文件写入/读取、跨站请求、锁或备份逻辑导致的数据损坏，请通过仓库的 Security Advisory 私下报告，不要先开公开 issue。请附：

- 复现步骤与最小样例；
- 受影响的版本；
- 是否涉及真实个人数据（不要附带真实记忆文件）。

## 已知取舍

- 捕获规则会过滤常见秘密模式，但不可能 100% 识别；不要依赖它防止秘密进入对话。
- 删除只保证从当前 `LOG.md` 移除并归档原文；MASTER/AGENTS/INDEX/历史备份/导出中的副本不会被自动擦除。
- DSH 没有可靠的会话结束钩子，写入发生在每轮 `turn/end`；强制结束应用可能丢失当前轮。
