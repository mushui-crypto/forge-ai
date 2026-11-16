# D03-E02 Proposal 预览契约

`POST /api/v1/projects/{projectId}/production-plans/{planId}/proposal-preview` 返回供前端消费的只读 JSON。该入口仅在注入测试 Adapter 的 Server Fixture 中开放。正常应用返回 `PROPOSAL_FIXTURE_ONLY`。请求沿用会话、Origin、CSRF 与 Idempotency-Key 检查。

| 请求字段 | 规则 |
|---|---|
| 路由中的 `planId` | 所属项目由已授权会话和路由作用域决定。请求体拒绝额外字段，包括项目或角色。 |
| `baseRevision` | 正整数，指现存正式 Plan Revision，从该版本读取冻结的 Brief Revision。 |
| `operation` | `create` 建议新增任务。保留已有任务。`adjust` 仅更新或移除指定任务。 |
| `userInstruction` | 必填，最多 2,000 字符。和 Brief、Workflow 内容一样作为不可信数据交给模型。 |
| `targetTaskIds` | create 为空数组。adjust 提供 1–30 个不同的基准版本任务 ID。 |
| `requestId` | 8–160 字符，等于 `Idempotency-Key`。作用域为项目和操作者。 |

服务端提供严格 JSON Schema 限定模型输出，使用同一 Schema 做本地运行时校验。模型只返回 summary、rationale、warnings、assumptions，以及带 reason 的类型化任务变更。任务沿用 D03-A 的 `ProductionTask` 形状和 Workflow 固定版本引用。旧混合区的阶段模板和 alias 型 capabilityRef 没有作为正式契约合入。E02 采用预览补丁，便于拒绝越出局部编辑范围的全量输出。模型不能提供权威的项目、计划或版本身份，这些值由服务器填充。

- 新增任务 ID 是预览别名 `proposal:NAME`，不得与已有任务或其他新增项重复。更新保留原 ID；删除没有替代任务。
- 合并到内存后，以 D03-A 的任务校验验证规模、依赖存在性、重复依赖和 DAG。删除被引用任务时，必须同时修复相应依赖，并将受修改的任务纳入显式目标。
- 新增或改变的 Workflow 引用必须在同一项目的固定 Revision 存在且仍活跃。可保留已有历史引用。目录首屏最多 30 项，只提供候选上下文。引用存在不构成 Runtime Preflight。
- 响应包含可信的计划与版本身份、确认 Brief 版本、目标任务、未直接修改的下游受影响任务，以及每项变更的 before/after、依赖增删和 Workflow 引用变化。响应具有 `validation: "valid"`。无效结构或变更返回错误，不产生成功预览。

主要错误码包括 `PROPOSAL_INPUT`、`PROPOSAL_TARGET`、`PROPOSAL_CONTEXT_LIMIT`、`PROPOSAL_INVALID`、`PROPOSAL_WORKFLOW`、`PROPOSAL_TIMEOUT`、`PROPOSAL_CANCELLED`、`PROPOSAL_REQUEST_RESERVED` 和 `IDEMPOTENCY_CONFLICT`。正式版本缺失沿用 E01 的业务错误。
