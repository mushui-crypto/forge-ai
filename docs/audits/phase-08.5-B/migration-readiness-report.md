# Migration Readiness Report

## 状态

只完成 Schema 对照和迁移准备设计。没有读取、复制、清理或更改任何 IndexedDB 数据，没有 Local/Cloud 双写。

## 映射及 ID 策略

| IndexedDB store / 正式模型 | PostgreSQL | 校验重点 |
|---|---|---|
| `project_directory`, `projects` | `projects` | 保留 ID、revision、当前 context/spec pointer |
| contexts / game specs | `project_contexts`, `game_specifications` | Project 归属、revision 连续性 |
| `canvas_documents`, `canvas_objects` | 同名表 | object/document ID、引用和 ArtifactSource 快照 |
| `assets`, specifications, versions | `assets`, `asset_specifications`, `asset_versions` | 版本数量、版本号链、父/恢复版本、metadata、material 引用 |
| `tasks`, TaskRun、Agent 扩展 stores | `tasks`, `task_runs`, `agent_*` | Task 到 run 次序、plan/context snapshot、invocation 到 run 关系 |
| workflow stores | `workflow_*` | Definition revision 与 execution snapshot 一致 |
| review stores | `reviews`, `review_actions` | 审核决策、幂等键、目标版本快照 |
| export store | `export_records` | source snapshot 和生成文件元数据；文件 Blob 不迁移 |
| `operation_journal`, `command_receipts` | 同名表 | scope、operation key、payload hash、终态及 result snapshot |
| `material_metadata`, material references | 同名表 | SHA、大小、URI；Blob 留在本地 |

迁移时业务 ID 原样保留，不生成替代 UUID。只有两个本地记录在不同隔离 scope 下发生同主键冲突时，必须暂停并报告，不能静默重映射。

## 未来迁移协议（未执行）

1. 建立只读导出快照和来源计数；先按 Project 做清单，不改写 Local store。
2. 按依赖顺序显式导入 Projects → Context/Spec → Canvas/Assets/Versions/Materials metadata → Tasks/Runs/Invocations → Workflow/Review/Export → Journal/Receipt。
3. 每个批次在 PG 事务中写入，并以迁移批次 ID / 原始 ID 实现可重入；冲突时比对 canonical payload hash，相同则计作已导入，不同则中止该 Project 批次。
4. 对每个 Project 对比各 store 数量、主键集合、版本链、关联边及快照 hash；验证无越项目关联，历史引用允许指向已永久删除资产。
5. 故障时停止导入；回滚未提交的 PG 批次。已提交批次仅通过标记隔离/补偿清除该批次新增行，并需先核验无并发使用；不删除或覆盖 IndexedDB 数据。
6. 在显式切换之前，用户继续留在 Local Mode。切换需要逐项目产品确认与可验证回退点，禁止静默双写。

该阶段没有迁移 CLI、浏览器迁移向导、回滚批次工具或两端数据验证实现；以上是将来执行约束，不是已交付功能。
