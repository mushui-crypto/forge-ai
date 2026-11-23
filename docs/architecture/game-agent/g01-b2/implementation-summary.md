# G01-B2 执行追踪首切片

基线为 2026-11-23 的 `main@d784800`，开发分支为 `codex/g01-b2-agent-trace`。实现使用当前 Server Mode 持久化数据。保留了工作区中已有的 G01-B1 和其他未跟踪文档。

## 页面和接口

项目管理和任务记录提供「执行追踪」入口。项目列表使用 `/?view=trace&project=<id>`，详情附加 `traceRun=<id>` 或 `traceTask=<id>`。详情可跳到首个失败或未知节点，并复制 Task、Run、Node ID。三种语义标记存放在当前页面内存中，刷新清除。

接口均位于 `GET /api/v1/projects/:projectId/agent-traces` 下。

| 路径 | 用途 |
| --- | --- |
| 根路径 | 项目运行列表及尚无 Run 的正式任务 |
| `/access` | 入口和页面权限复验 |
| `/runs/:runId` | 精确定位 Run |
| `/tasks/:taskId` | 查看未执行规划，已有 Run 时展示最新执行 |

`FORGE_AGENT_TRACE_ENABLED=true` 启用接口，默认关闭。独立 `agent.trace.read` 权限沿用现有 owner/admin 角色和活动项目成员检查，沿用请求事务内的会话、成员锁。详情和列表都在授权后查询。入口取服务端能力，权限撤销由导航、窗口恢复、页面重试和可见期间的 15 秒权限复验处理。诊断状态隔离到用户、项目、角色和会话刷新周期。切换项目、登出或隐藏页面时回收已加载数据。HTTP 响应为 `no-store`。

## 证据和实现取舍

- Director 以触发消息关联和 `director_message` 标识呈现回合授权，正式任务用 Run 快照的确认时间及提交时的 Plan revision。正式确认会把计划修订号推进一位，计划详情保存原修订号。
- Run 步骤实际由 `task_runs.payload.steps` 持久化。虽然迁移定义了 `task_run_steps`，当前 `saveRun` 没有写入该表。
- `agent_conversation_replies` 仅有 Run 主键。Viewer 呈现已提交证据与「时间未记录」，不从会话中挑一条最近回复充当精确关联。
- 工具与图像调用只在同 Run、有效索引、工具合同相符且父调用唯一时关联。已提交候选保留 slot，未提交候选逐图失败没有可靠证据。
- 标题采用固定执行类型。项目内业务文本没有稳定的安全摘要来源，详情显示明确的结构化证据。
- 产物跳转复用画布、资产版本和项目素材列表。素材路径定位到已有素材行。画布跳转定位到文档。已删除、跨项目或当前存储能力不可用的引用给出统一缺失状态。
- 未修改 Runner、Adapter、计划、控制、恢复、数据库架构或生产配置。

## 文件

| 文件 | 职责 |
| --- | --- |
| `server/src/api/business-router.ts`、`router.ts`、`modules/authorization/policy.ts` | API、诊断权限和访问日志路由模板 |
| `server/src/modules/agent-runtime/trace-read.ts` | 参数、分页、证据投影、批量产物验证 |
| `src/agent/trace-contract.ts` | 前后端共用 DTO |
| `src/server-mode/AgentTraceViewer.tsx`、`agent-trace.css`、`ServerModeWorkspace.tsx` | 入口、深链、筛选、时间线、临时标记及现有工作区集成 |
| `scripts/g01-b2-trace-fixture.mjs`、`g01-b2-trace.test.mjs`、`g01-b2-trace-browser.mjs` | 零费用 fixture、HTTP 与真实 Chrome 验收 |
