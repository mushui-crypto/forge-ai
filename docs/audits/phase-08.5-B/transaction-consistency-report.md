# Transaction & Consistency Report

## PostgreSQL 事务

`withTransaction()` 为事务借用单一 PoolClient，执行 `BEGIN` / callback / `COMMIT`，异常时 `ROLLBACK` 并释放连接。传入事务上下文后创建的所有 Repository 共用这一 client。嵌套事务拒绝执行。

迁移以 PostgreSQL advisory lock 串行化执行；每个版本独立事务提交，并在 `schema_migrations` 记录 SHA-256。相同迁移重跑不再应用；已应用文件被修改时立即失败，要求新增后续迁移。

## Revision 和幂等

Project 更新带 `WHERE revision = expectedRevision`，零行命中时区分不存在与版本冲突。Definition/Execution/Review/Export revision updates use locked rows and expected revisions. Workflow/Review operations and actions use Project-scoped unique idempotency keys; same immutable inputs replay, changed input conflicts. `command_receipts` keeps project/global scope with service, operation and idempotency key; same payload hash replays the saved result.

唯一键、外键、约束冲突归一化为不泄露 SQL 的 `PersistenceError`。数据库断连/超时标记为可重试；唯一键冲突本身不自动重试。

## 一致性边界

- 同一 PostgreSQL 事务可以保证领域行、Journal 和 Receipt 原子提交。
- IndexedDB 与 PostgreSQL 之间没有跨库原子性；本阶段不双写、不迁移。
- 本地 Material Blob 与 PostgreSQL metadata 之间没有跨存储事务。元数据提交失败不得宣称 Blob 同步成功；需由未来流程定义补偿/孤儿清理。
- TokenBox/模型供应商请求不在 PostgreSQL 事务中。请求超时仍可能存在供应商已处理但响应丢失的状态；AgentInvocation 应保留 `outcome_unknown`，不得盲目重放有副作用工具。
- Journal 的持久化为恢复提供依据，但本阶段没有后台恢复 Worker；进程重启后尚无自动扫描/恢复执行路径。

## 删除语义

软删除保留 Asset 行并写 `deleted_at`。永久删除先归档 AssetVersion 快照到 tombstone，再删除活动 Asset 聚合；TaskRun、Canvas、Workflow/Review 领域快照以原始 JSON/ID 保留，不因当前资产删除而级联丢失。浏览器已有清理规则未修改。

Workflow Definition、terminal Review 和 Ready/Failed Export 使用归档标记，不物理删除定义历史、决策或 Export revisions。归档行仍可按正式 ID 读取；项目列表查询跳过已归档记录。
