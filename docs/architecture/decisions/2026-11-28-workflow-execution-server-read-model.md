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

回滚只需让 API 路由恢复到本文件迁移前的查询实现；数据库列、表、旧 Attempt reader 和 Local IndexedDB 兼容仓库均不删除、不迁移、不重放。版本字段是增量响应元数据，现有前端继续消费原有 DTO 字段；当前没有自动版本回退或双读实现，回滚通过部署上一版本完成；本批次没有改变写入、状态转换、lease、unknown outcome 或 retry 行为。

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


## 2026-11-29 复核与验证

真实前端消费者包括 CanvasExecutionController/ServerConnectionCanvas 的 history/detail/nodes port、Canvas Output 的 detail/cancel 读取、ProductionTaskRuns 的执行结果面板、ServerModeWorkspace 的执行列表和 Workflow 结果/Promotion 面板。五个执行读 API 通过同一适配器；内容验证、图片/文本 Promotion、Output Cards 导出和 Canvas 结果选择仍由现有独立职责模块读取成功 Attempt/不可变 Slot，未宣称这些模块已合并。Local Phase 04 Service/Repository 只在兼容与回归边界存续，不是云端 fallback。

已恢复缺失 execution 的 logs/nodes 404 和非生产 includeTextPromotion 兼容选项；没有修改状态写入、重试、schema 或既有锁文件。运行仓库本地 127.0.0.1:54330 测试容器；restart reader fixture 创建并删除独立随机测试数据库，没有连接生产。46/46 基础 reader/API 契约通过，覆盖权限、取消、过期 lease 恢复、retry 拒绝与 API 重启后历史结果一致性。

最终复跑基础 suite 48/48 通过（新增缺失日志/节点及 promotion flag 回归）；Scheduler/Canvas/non-media/output suite 112 通过、2 个媒体隔离测试跳过。typecheck、lint、生产构建通过；未做 Linux 媒体验收或浏览器视觉验收（无 UI 修改）。
