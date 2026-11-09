# IndexedDB Schema v3 报告

数据库名：`forge-p045-infrastructure`；版本：3。入口仍为统一 `DatabaseManager`，本阶段没有创建第二个数据库。

## Object Store

| Store | 主键 | 内容 / 索引 |
|---|---|---|
| `id_registry` | `idKey` | 延续 B02；`allocationKey` 唯一索引 |
| `legacy_id_mappings` | `legacyKey` | 延续 B02；`mappingCommandKey`、`targetKey` 唯一索引 |
| `materials` | `materialId` | 延续 B02，持久化 Blob |
| `material_metadata` | `materialId` | 延续 B02，项目素材元数据 |
| `material_pin_receipts` | `receiptKey` | 延续 B02；`materialId` 非唯一索引 |
| `command_receipts` | `commandKey` | 保留既有 v2 收据 Store，不取代聚合权威收据 |
| `operation_journal` | `operationKey` | 延续同一 Store；`commandKey` 唯一、`scopeKey` 查询索引 |
| `project_directory` | `id` | 全局目录单例，值 ID 为 `directory`，保存项目 ID 与创建操作关联 |
| `projects` | `id` | Project + Context + GameSpecification 聚合；`projectId` 索引 |
| `canvas_documents` | `id` | CanvasDocument + CanvasObject 聚合；`projectId`、多值 `materialIds` 索引 |
| `assets` | `id` | Asset + Specification + 不可变 Versions + AssetOperationReceipt 聚合；`projectId`、多值 `materialIds` / `canvasObjectIds` 索引 |
| `tasks` | `id` | Task + AgentPlan + TaskRuns 聚合；`projectId`、多值 `runIds` 索引 |
| `workflow_definitions` | `id` | Workflow Definition revision 历史；`projectId` 索引 |
| `workflow_executions` | `id` | WorkflowExecution + 节点运行 + 操作阶段记录；`projectId`、`taskRunId` 索引 |
| `review_records` | `id` | Review + ApprovalAction + ReviewOperation 聚合；`projectId`、`taskRunId` 索引 |

CanvasObject、CanvasObject 子记录、TaskStep、RunLog、WorkflowNodeRun、ApprovalAction 与操作阶段按冻结聚合边界嵌在其根记录中，不为每个嵌套值另建 Store。AssetOperationReceipt 与 Asset 同聚合持久化，AssetVersion 内容不可变。索引均是查询加速入口；权威内容在聚合记录中。

## 升级和数据保留

`DatabaseManager` 只接受已知 v1/v2 → v3 升级路径；现有 v2 Store 与记录不删除。升级前验证旧 Store、主键及关键索引，不认识的结构 / 版本返回 `UNSUPPORTED_SCHEMA` 并停止。`blocked`、升级失败和事务错误不会回退或自动重建旧库；旧连接可继续读取原版本。

自动化测试用 fake-indexeddb 验证 v2 → v3 升级与保留素材 Blob、metadata、pin 和 Journal 记录；真实 Chrome 测试验证旧素材及 metadata 保留、v2 升级被阻塞后原数据库仍为 v2。用户的真实业务存储未迁移。
