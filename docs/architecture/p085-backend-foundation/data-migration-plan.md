# IndexedDB → PostgreSQL 数据迁移计划

## 现状和原则

**当前已有能力**：IndexedDB `forge-p045-infrastructure` v5 包含项目目录、projects、canvas_documents、assets、tasks、workflow_definitions、workflow_executions、review_records、export_records/files、materials/metadata、journal/receipts 和 P08 三个 Agent 扩展 store。正式领域 ID 字符串，Project scope 贯穿领域；Asset 聚合保有不可变 AssetVersion；TaskRun 保存计划/上下文快照；Canvas 来源快照在 Task/Run Context 中。具体 schema 以 `src/infrastructure/database/database.ts` 与 `src/infrastructure/repository/domain.ts` 为准。

**架构建议**：任何导入均为显式、增量、可重入的复制；ID 原样保留。云端完成全量校验和用户确认前，不删 IndexedDB、不升级其 schema、不改变本地 Demo 行为。拒绝“首次登录自动上传所有本地数据”。

## 映射

映射是逻辑目标表建议，并非已实现 SQL DDL。优先把大型可变 JSON 子集合正规化为子表以支持状态查询；快照可保留 JSONB，以保持历史原貌。

| IndexedDB store / 记录 | PostgreSQL 目标 | 关键映射与约束 |
|---|---|---|
| `project_directory`、`projects` | `projects`、可选 `project_directory` 不再需要 | project ID 原样保留；唯一项目 ID；名称/时间/revision；目录排序可由 created_at + ID 查询替代 |
| project aggregate 中 Context、GameSpecification | `project_contexts`、`game_specifications` | 保留记录 ID、project ID、revision 和创建时间；项目当前指针使用 FK；旧快照不被覆写 |
| `canvas_documents` aggregate + CanvasObject | `canvas_documents`、`canvas_objects` | 原 document/object ID；同项目 FK；document revision；对象 `content` JSONB；引用 ID 保留并校验 |
| `assets` aggregate | `assets`、`asset_specifications`、`asset_versions` | Asset/Spec/Version ID 均保留；version number 唯一 `(asset_id, version_number)`；父/恢复版本自引用；currentVersion 必须属同资产 |
| Material stores | `materials` metadata + S3 object | 保留 Material ID、SHA-256、size、MIME、原文件名与 state；S3 key 为服务端生成并唯一，不以浏览器 URI 作 bucket key |
| `tasks` aggregate | `tasks`、`agent_plans`、`task_runs`、`task_steps`、`task_logs`、snapshot JSONB | Task、Plan、Run、步骤、日志 ID 原样；runNumber 唯一；context/plan/definition 快照不可变或追加版本 |
| `agent_plan_details` | `agent_plan_details` | ID/taskId/planRevision 原样；`(task_id, plan_revision)` 唯一；schemaVersion/runtimeMode/steps JSONB |
| `agent_run_details` | `agent_run_details` | TaskRun ID 为主键并 FK 到 TaskRun；保存不可变运行计划快照 |
| `agent_invocations` | `model_invocations`、`tool_invocations` 或 `agent_invocations` | Invocation ID、Task/Run/Project、status、started/completed、provider/model/requestId、真实 usage 与脱敏输入输出引用；按审计查询索引 |
| Workflow definitions/executions | `workflow_definitions`、`workflow_definition_revisions`、`workflow_executions`、`workflow_node_runs` | Definition ID + revision 唯一；执行快照和关联 TaskRun；所有 node run ID 原样 |
| Review records / ApprovalActions | `reviews`、`approval_actions` | 原 ID/decision/actor/comment；同项目 FK；幂等键唯一；审核输出 version 引用 |
| `export_records/files` | `export_jobs`、`export_source_snapshots`、文件对象 metadata | Export ID、状态、来源快照和幂等键；实际 ZIP/文件字节进 S3 |
| `operation_journal`、`command_receipts`、Asset receipts | `operation_journal`、`command_receipts` | 保留 operationId/key/hash/state/snapshot/timestamps；项目 scope；唯一 `(scope, service, operation, idempotency_key)` |
| ID allocation / legacy mappings | `id_allocations` 仅必要时；导入审计表 | ID 保留后不必复制浏览器分配器状态；历史映射需要兼容查询时单独保留，不作为新业务 ID authority |

## 导入算法

1. **发现/预检（只读）**：用户明确选定 Demo/Project，读取所有相关 store 和 Blob；逐记录 schema 校验、项目归属/FK 校验、枚举与 revision 校验；生成本地导出清单、计数和 SHA-256 汇总。坏数据原样保留并列出，不静默丢弃。
2. **云端导入会话**：服务端为当前 actor/project 建立 `migration_id` 与目标映射。用数据库约束保证 `(migration_id, entity_type, source_id)` 唯一。ID 保持不变；若目标 ID 已存在且数据 hash 相同，计为已导入；不同则 conflict，禁止覆盖并要求用户决策。
3. **分批导入**：小型关系数据按 project/aggregate 分批事务；先实体基础记录，再引用、历史版本、Task/Workflow/Review/Invocation。每批记录 source revision/hash 和计数，重复请求可安全重放。保留 tombstone/deleted 状态和历史版本，不只导入 current。
4. **素材**：上传到隔离的临时 S3 key，服务端校验长度/摘要/媒体类型后 finalize 成正式对象；metadata/asset version 引用与 DB 提交使用 `pending → uploaded → committed` 状态。对象操作失败可重试；清理器只删除超时、未引用且无活动 migration/job 的临时对象。
5. **校验与确认**：比较源/目标每类记录数、版本链、当前版本指针、Project 关联、Context 快照、Canvas 来源快照、Material 哈希、Journal/Receipt 数量和 Invocation 终态/unknown 数。返回可下载报告；只有通过且用户确认才将本项目云端标记为 active。
6. **切换/恢复**：本地模式原样保持；云端模式切换为 API 数据源，失败可退回本地原数据库。云端一旦继续编辑，退回本地不自动反向合并；明确显示最后同步点，并由用户发起新迁移/导入处理冲突。

## 幂等、事务、并发

- 客户端命令键保留当前 `idempotencyKey` 语义；API 幂等记录以 actor/project/service/operation/key 唯一。服务器计算 canonical payload hash，不信任调用方 hash。相同 key/hash 返回原结果，hash 不同返回 `IDEMPOTENCY_CONFLICT`。
- PostgreSQL 聚合写使用事务 + `expectedRevision` 条件更新/行锁；冲突回 `REVISION_CONFLICT`，不静默 last-write-wins。唯一/FK/check 约束作为最后防线。复用现有锁语义，不要求全局串行。
- 同数据库实体、revision、Receipt、Journal 以及 outbox 记录同一事务提交。外部 Provider 与 S3 不能包在 DB 事务中；先落 pending Invocation/Job，再执行，随后条件更新结果。
- Agent 不确定的 Provider 调用标 `outcome_unknown`，不自动重放；恢复前先用 provider request ID/自有幂等能力核对。无供应商去重能力时要求人工或显式新 Run。

## 一致性和回滚

**架构建议**：第一版不做 Local+Cloud 同步双写，也不做静默后台自动迁移；采用用户选定项目的“复制、核验、切换”。导入批次失败仅回滚当前数据库批次/临时对象，不清空本地数据。已提交的云端部分导入由 `migration_id` 可重入续跑；用户取消时以 migration 状态封存，不删除与既有云端数据共享的记录。

错误恢复依序：重试同批（幂等）→重新上传未完成素材→重新校验→取消迁移并留存源数据。目标冲突、损坏 source Blob 或版本链不完整时停止激活，给出 record ID 和修复建议；不造默认值、不把未验证素材绑定到历史版本。

## 本地与云端并存

**架构建议**：`LocalDemoDataSource` 与 `CloudApiDataSource` 显式选择，项目状态包含 `local` 或 `cloud` 来源标识；本地数据继续写原 IndexedDB。首次登录创建云端项目不自动复制本地内容；“导入项目”单独预览并确认。切换后 API 为权威，本地副本只读保留快照，除非之后批准一套明确定义的双向同步协议。

## 待产品决策

- 是否首期支持本地项目导入；源项目导入后 ID 碰撞应显示合并工具还是要求用户改选目标。
- 导入是否迁移用户可见的历史操作日志、错误详情与已删除记录。
- 云端“取消导入”对部分已上传但未引用的素材保留多久；数据保留和删除时限。
- Local/Cloud 项目是否允许共享同一 ID 空间及跨模式复制引用。
