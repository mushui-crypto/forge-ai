# P09-B03｜Workflow Execution API 实施记录

日期：2026-11-11。状态：已实现；本地 PostgreSQL 专项测试通过。范围为执行请求控制 API，不包含调度、节点执行器或模型调用。

## API

统一前缀 `/api/v1/projects/:projectId/workflows`，实现：

| 方法 | 路径 | 行为 |
|---|---|---|
| POST | `/executions` | 创建并持久化一个 pending Execution；返回 202，幂等重放返回 200。响应含 executionId、jobId、taskRunId、workflowId、definitionRevision、status、revision、selectedNodeIds、createdAt、pollUrl。 |
| GET | `/executions` | 按 status、definitionId、limit、cursor 查询摘要，稳定按 createdAt/id 倒序。 |
| GET | `/executions/:id` | 查询状态、revision、NodeRun 安全摘要、recoveryState 与 cancelRequested。Owner/Editor 可读 Definition/Context 快照；Admin/Viewer 不返回敏感快照。 |
| GET | `/executions/:id/nodes` | 游标查询安全 NodeRun 摘要。 |
| GET | `/executions/:id/logs` | 游标查询追加式事件元数据，不返回原始 payload。 |
| POST | `/executions/:id/cancel` | 排队态原子取消；运行态记录取消请求并等待安全检查点。 |
| POST | `/executions/:id/retry` | 复核权限与 revision；当前因安全重试 lineage/scheduler 未实现而明确拒绝。 |

写请求使用 Session、CSRF 与 `Idempotency-Key`。创建契约拒绝未识别字段；输入只能引用项目内固定 AssetVersion，不接受 latest。当前 scope 支持 `all`、单节点 `single`（所需输入须通过绑定提供）及所选节点上游闭包 `dependencies`；未知或不闭合输入拒绝。

## Service 与持久化

`WorkflowExecutionApi` 负责鉴权、Definition revision 读取、v1/schema/Registry 与 Graph 校验、scope/Port/Input 校验、能力门禁以及响应投影；HTTP handler 只解析路由并调用 service。生产 Registry 当前 9 个节点仍不可执行，故生产创建返回 `503 UNSUPPORTED_NODE_CAPABILITY`，不会写入 execution/job。集成测试通过测试专用 Fake Registry 验证创建路径。

创建复用 B02 `createExecutionJob`：Execution、不可变 Snapshot、Task/AgentPlan/TaskRun、Job 与 queued event 在同一 PG transaction 写入。幂等 fingerprint 对语义字段稳定排序，作用域为 project + actor + key；相同请求重放原记录，不同请求返回 409。新增 Migration 018 仅为 Job 增加持久取消请求时间/操作者字段，并有成对空值约束。

## 权限与安全

| 项目角色 | 查询摘要 | 执行 | 取消/重试 | Definition/Context 快照 |
|---|---:|---:|---:|---:|
| Owner | 是 | 是 | 任意执行 | 是 |
| Editor | 是 | 是 | 仅本人启动 | 是 |
| Admin | 是 | 否 | 否 | 否 |
| Viewer | 是 | 否 | 否 | 否 |

每次资源访问都在 project scope 内按 ID 查询；跨项目与无权限资源对外返回 404。Session 活跃性、CSRF、项目权限和父子关联均重新校验。Viewer/Admin 只能读取 execution/node/event 安全摘要；事件不返回 payload。Provider 凭据不进入请求或响应。创建限流目前为进程内 actor+project 30 次/分钟，429 带 Retry-After；多进程部署不能共享计数，正式多实例前需接入既有共享限流能力或限制为单实例。

## 状态控制

- 创建只确认 durable request，状态为 pending，Job 为 queued，不表示节点开始或执行完成。
- Queued/WaitingApproval 取消在单事务中更新 Execution、NodeRun、TaskRun、Job、event；重复取消返回已取消状态。
- Running 取消只写 `cancel_requested_at/by` 与 event，不撤销 lease、不提前终结；Worker 完成入口拒绝覆盖取消请求。过期 lease recovery 才会安全终结取消。
- Completed/Failed 取消返回状态冲突；`outcome_unknown` 取消/重试均以 409 拒绝。
- Retry 不复活旧 Execution；当前返回 `503 CAPABILITY_UNAVAILABLE`，且不会产生新记录。待 B04 retry lineage/调度能力到位后再实现合同。

## 错误语义

实现包括 `UNAUTHENTICATED`、`NOT_FOUND`、`REVISION_CONFLICT`、`INVALID_WORKFLOW_GRAPH`、`UNSUPPORTED_DEFINITION_VERSION`、`UNSUPPORTED_NODE_CAPABILITY`、`INVALID_EXECUTION_SCOPE`、`INVALID_ASSET_REFERENCE`、`INPUT_UNAVAILABLE`、`IDEMPOTENCY_CONFLICT`、`EXECUTION_STATE_CONFLICT`、`RATE_LIMITED`、`OUTCOME_UNKNOWN`、`CAPABILITY_UNAVAILABLE`、`INVALID_CURSOR` 与 `INVALID_LIMIT`。状态遵循 400/401/404/409/422/429/503，不以 200 包裹错误。

## 测试与边界

- `scripts/p09-b03-execution-api.test.mjs`：39 项 PostgreSQL/API 集成断言通过，涵盖权限、CSRF、能力拒绝无副作用、原子创建、幂等与并发、游标/筛选、快照脱敏、项目隔离、输入/版本校验、取消/recovery、重试拒绝。
- `npm test` 收录 B03 测试（脚本 glob）。`npm run test:postgres` 显式收录 B01/B02/B03。
- 完成后另记录项目级回归命令结果。

**B03 只完成执行控制 API，不代表 Workflow Scheduler 已上线。** 尚未实现真实 Node Executor、Scheduler、暂停/审批工作流、重试 lineage、共享多进程限流或 Provider 调用。B04 前置条件：明确 Worker dispatch/lease 驱动、真实 Executor capability contract、取消检查点、终态重试新 TaskRun/Execution 的 lineage 事务、共享限流部署策略；继续保持生产节点不可执行，直到实现和验收真实执行能力。

## Migration 与回滚

018 additive 增加两个 nullable 字段及配对约束，不重写旧记录、不清理数据。回退应用代码时保留新增列；没有自动 down migration，避免破坏控制审计信息。
