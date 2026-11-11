# Database Schema Report

## 已实现 Schema

迁移 `001_initial.sql` 建立基础表；`002_workflow_review_export_repositories.sql`、`003_export_timestamps.sql` 以新增迁移补齐领域结构，不回写已应用迁移：

- 项目与上下文：`projects`、`project_contexts`、`game_specifications`。
- 画布：`canvas_documents`、`canvas_objects`；每个对象保存完整 JSON 和不可变 `source_snapshot`。
- 素材：`assets`、`asset_specifications`、`asset_versions`、`asset_history_tombstones`。
- 执行：`tasks`、`agent_plans`、`task_runs`、`task_run_steps`、`task_run_logs`、`agent_plan_details`、`agent_run_details`、`agent_invocations`。
- 工作流/审核：`workflow_definitions`、`workflow_executions`、`workflow_node_runs`、`reviews`、`review_actions`。
- 导出/材料：`export_records`、`material_metadata`、`material_references`。二进制 Material Blob 不入库。
- 可靠性：`operation_journal`、`command_receipts`；迁移器另建 `schema_migrations`。

## 设计说明

- 所有领域主键按正式 ID 用 `text` 保存；Revision、版本号、时间戳有独立列，同时以 `jsonb payload` 保留冻结领域对象，避免只保留投影字段而丢失业务信息。
- 子实体包含 `project_id`，复合外键将 TaskRun、Workflow 和 Review 等关联限制在同一 Project。查询 Repository 也必须显式使用 Project ID。
- Task/TaskRun、Workflow 定义/执行、AssetVersion、AgentInvocation 分开保存；快照列用于恢复执行当时的定义、上下文和来源。
- Canvas 对象 source snapshot 不通过 Asset 外键限制生命周期。Asset 永久删除路径将版本快照写入 tombstone 后再删除当前聚合；历史快照引用仍可追溯，不对外伪造“当前 Asset 存在”。
- 幂等唯一约束分别区分 Project 和全局作用域；相同 key 不同 payload hash 是冲突。
- 表结构没有关联本地文件路径以外的 Blob 内容，也没有对象存储实现。

## 映射覆盖

| 领域模型 | PostgreSQL 映射 | 状态 |
|---|---|---|
| Project / Context / GameSpecification | 项目、版本化上下文表 | Schema 已建；Project/Context 基础 Repository |
| Canvas / CanvasObject | 文档、对象、source snapshot JSONB | Schema + 基础写/读 |
| Asset / Specification / Version | 聚合、规格、版本快照与删除 tombstone | Schema + Asset/Version 基础方法 |
| Task / TaskRun / AgentPlan | 任务、运行、计划与步骤日志 | Schema + Task/TaskRun 基础写入 |
| AgentPlanDetail / AgentRunDetail / AgentInvocation | Agent 扩展和调用追踪 | Schema；Invocation 基础写/查 |
| Workflow / Review | Definition、Execution、NodeRun、Review、Action、Operation history | Schema + Repository |
| Export | 导出记录、来源快照、revision history | Schema + Repository（不保存 Blob） |
| Journal / Receipt | journal 状态与命令结果快照 | Schema + Receipt/Prepare 基础能力 |
| Material metadata/reference | 元数据、引用 | Schema + metadata upsert；Blob 仍本地 |

“Schema only”不表示 Service 可使用该模块写入 PostgreSQL。

`002` 新增 `workflow_definition_revisions`、`workflow_operations`、`review_operations` 和 `export_revision_history`；为 Execution、NodeRun、Review 加入 Repository revision 与归档标记。WorkflowExecution 的 DefinitionRevision 外键改指向历史版本表，Definition 更新后旧 Execution 仍有效。WorkflowStart/ReviewOpen 可早于主实体提交，所以 operation 表刻意不对 Execution/Review 设置强制外键。`003` 为 Export 记录添加创建/更新时间，并从 JSON 快照回填。
