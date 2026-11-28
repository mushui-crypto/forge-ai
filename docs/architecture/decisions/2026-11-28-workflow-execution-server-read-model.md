# Workflow Execution Server Read Model

日期：2026-11-28

状态：已实施的小批次；后续删除项待确认

## 决策

Workflow Execution 的状态和结果读取统一经过 `WorkflowExecutionReadModel`。它是 Server-only 的版本化读模型，当前版本为 `readModelVersion: 1`，由以下真实 API 调用方使用：

- `GET /api/v1/projects/:projectId/workflows/executions`
- `GET /api/v1/projects/:projectId/workflows/executions/:executionId`
- `GET /api/v1/projects/:projectId/workflows/executions/:executionId/nodes`
- `GET /api/v1/projects/:projectId/workflows/executions/:executionId/logs`
- `GET /api/v1/projects/:projectId/workflows/executions/:executionId/outputs`

读模型的权威来源是 PostgreSQL 的 `workflow_executions`、`server_workflow_jobs`、`workflow_node_runs`、`workflow_node_attempts`、`workflow_output_operations`、`workflow_output_batches` 和 `workflow_output_slots`。状态语义保持分层：Execution 是用户可见领域状态，Job 是租约/恢复状态，NodeRun/Attempt 是节点证据，OutputSlot 是已提交结果；读模型只负责稳定映射，不把这些表合并成新的写聚合。

## 兼容和回滚

`workflow_node_attempts` 中没有 Batch/Slot 的历史成功 Attempt 仍由结果列表返回，并标记 `legacy: true`；这保留了真实 v1 reader 契约，且不修改历史行。结果内容和 Promotion 继续从 `workflow_output_slots` 及其已验证 Material 读取，因此刷新、Worker 重启、恢复和 Promotion 都不会从 UI 或 Local 数据推断结果。

回滚只需让 API 路由恢复到本文件迁移前的查询实现；数据库列、表、旧 Attempt reader 和 Local IndexedDB 兼容仓库均不删除、不迁移、不重放。读模型版本不识别时，调用方可以回退到旧 DTO；本批次没有改变写入、状态转换、lease、unknown outcome 或 retry 行为。

## 淘汰边界

本批次删除了 API 内部对 Execution/Job/Node/Output 查询的平行组合实现，保留 `readCommittedInlineOutputs` 作为读模型内部的历史兼容适配器。满足以下条件后才能删除该适配器和 `legacy` 字段：所有 v1 reader、旧表 fixture、Phase 04 Local 回归路径和外部导入数据均完成迁移，并有一次包含刷新、Worker 重启、输出恢复、Promotion 和旧 Execution 的验收记录。未满足前禁止删除旧表或将 Local WorkflowService 改成写入口。

## 状态映射

| 读模型字段 | 来源 | 语义 |
| --- | --- | --- |
| `execution.status` | `workflow_executions.payload.status` | 用户可见 Execution 状态 |
| `recoveryState`, `workerActive` | `server_workflow_jobs.recovery_state/state/lease_*` | 操作租约和恢复提示 |
| `nodes[].status` | `workflow_node_runs.payload.status` | 节点当前状态 |
| `nodes[].outputs` | 成功 Attempt 的 `outputs`，经安全投影 | 已提交节点输出摘要 |
| `outputs[].slots` | `workflow_output_slots`，关联成功 Attempt | 不可变结果槽位 |
| `outputs[].legacy` | 是否存在对应 `workflow_output_batches` | v1 历史兼容标记 |

