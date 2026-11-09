# 目标业务数据模型（提案）

本文件是 Mock 集成契约提案，不表示这些实体已在应用中实现。遵循已确认的 [ADR-001](https://app.notion.com/p/410ac9046c55814a8c55d261dbfa0485)：单一 Game Director 协调共享 Task / Run；画布、专业编辑器和自然语言均可发起任务，Workflow Execution 对 Run 可选。

```mermaid
erDiagram
 PROJECT ||--o{ PROJECT_CONTEXT : owns
 PROJECT ||--o{ GAME_SPECIFICATION : owns
 PROJECT ||--o{ CANVAS_DOCUMENT : owns
 CANVAS_DOCUMENT ||--o{ CANVAS_OBJECT : contains
 CANVAS_OBJECT ||--o{ CANVAS_REFERENCE : references
 PROJECT ||--o{ ASSET : owns
 ASSET ||--o| ASSET_SPECIFICATION : has_current
 ASSET ||--o{ ASSET_VERSION : has
 ASSET_VERSION ||--o{ ASSET_LINEAGE : relates
 PROJECT ||--o{ TASK : owns
 TASK ||--o{ AGENT_PLAN : plans
 TASK ||--o{ RUN : executes
 RUN ||--|| AGENT_CONTEXT_SNAPSHOT : freezes
 RUN ||--o{ TOOL_INVOCATION : calls
 RUN ||--o{ SKILL_INVOCATION : calls
 RUN ||--o{ MODEL_INVOCATION : calls
 RUN ||--o{ WORKFLOW_EXECUTION : optionally_uses
 WORKFLOW_DEFINITION ||--o{ WORKFLOW_EXECUTION : versions
 WORKFLOW_EXECUTION ||--o{ WORKFLOW_NODE_RUN : contains
 RUN ||--o{ REVIEW_RECORD : requests
 REVIEW_RECORD ||--o{ APPROVAL_ACTION : records
 RUN ||--o{ ASSET_VERSION : produces
```

图中产物边表示一个 Version 至多一个主要来源 Run，可另外通过 Lineage 表示多个输入；手工创建的 Version 可无 Run。旧数据缺失关联时保持 unknown，不能根据文案猜测。

| 域 / 实体 | 本轮集成必须的字段与不变量 | 优先级 |
|---|---|---|
| Project | 稳定字符串 `id`、名称；所有关联强制匹配 `projectId`。旧数字 Asset ID 映射必须无冲突且可逆。 | 当前必须 |
| ProjectContext | `id/projectId/revision`、世界观、风格及引用；运行创建时取值快照。Project 的当前上下文指针与旧 `description/style/specs` 通过兼容层映射。 | 当前必须 |
| GameSpecification | `id/projectId/revision`、目标平台、玩法/引擎/范围等可选字段；不把现有临时展示文案称为真实规格。 | 当前预留接口；最小 Mock 字段按验收需要 |
| CanvasDocument | `id/projectId/revision`、对象集合；旧按项目 key 的数组经适配后获得确定性 document ID，不能写回旧 key。 | 当前必须 |
| CanvasObject / CanvasReference | 对象稳定 `id/documentId` 与类型/位置；Reference 包含输入/资产/版本 ID；正式 Asset 独立存在，删除对象不级联删除资产。 | 当前必须 |
| Asset | `id/projectId/type/name/currentVersionId`、可选来源 document/object/task/run；当前版本指针可与最新创建版本不同；默认重复保存同一来源不重复创建，明确选择可独立创建。 | 当前必须 |
| AssetSpecification | `id/assetId/projectId/revision`、用途、风格、目标尺寸/格式/引擎/约束/引用；普通修改只更新规范及其 revision，不自动创建 Version。目标规格与实际文件元数据分开。 | 当前必须 |
| AssetVersion | `id/assetId/projectId/versionNumber/parentVersionId`、不可变规范快照、文件/演示素材引用、actualMetadata、来源 `taskId/runId`、创建时间；新记录创建后不可覆盖。恢复必须追加新记录；缺失旧快照/时间保持 unknown。审核/生命周期变化采用独立记录，避免修改版本内容。 | 当前必须 |
| AssetLineage | 来源/目标类型与 ID、关系类型，Version 与 Derived Asset 是不同实体。 | 当前必须的来源引用；复杂关系图后续 |
| Task | `id/projectId/initiator/intent/source/createdAt`；一个目标有 0..N Run；直接、画布、编辑器及手动 Workflow 使用同一任务身份。现有 AgentTask 仅作旧模型或视图适配。 | 当前必须 |
| AgentPlan | `id/taskId/revision/steps/approval`；用户确认后用于特定 Run 的计划快照。 | 当前必须 |
| Run | `id/taskId/projectId/status/startedAt/completedAt`、plan/context refs、预算、审批、日志、产物与错误；重试建立新 Run 并保留历史。现有 TaskRun 可通过别名/适配承接，禁止仅改名破坏旧存储。 | 当前必须 |
| AgentContextSnapshot | 运行时固定 Project Context、关联 Asset、Specification、当前 Version，附 ID/revision/值及来源；校验项目一致，内容拷贝，后续编辑不改变历史。 | 当前必须 |
| WorkflowDefinition | `id/projectId` 或明确共享范围、revision、节点/依赖；执行时固定 definition revision/snapshot。 | 当前必须 |
| WorkflowExecution / WorkflowNodeRun | execution `id/runId/projectId/definitionId/revision/status`，node run `id/executionId/nodeId/status`；一个 Run 可有零或多个 execution；独立高级入口也创建/关联统一 Task/Run，旧无归属历史只读。 | 当前必须 |
| ToolInvocation / SkillInvocation / ModelInvocation | `id/runId/projectId`、能力/版本、输入输出引用、状态、耗时/错误；Model 另需 provider/model/version、计量单位/用量、预算快照；实际与 Mock 标记不可混淆。 | 当前 Tool/Model 的最小可追踪接口；Skill 后续 |
| ReviewRecord / ApprovalAction | review `id/runId/projectId`、可选 execution/nodeRun、目标版本/变更、状态；action `id/reviewId/decision/comment/actor/time/idempotencyKey`。批准与输出版本关联，重复提交返回既有结果；退回不产生批准版本。 | 当前必须 |

## 快照、状态与来源规则

- 同时保存执行时 Project、Asset、Specification、Version、Workflow Definition 版本快照；Task 可保存建单快照，Run 在开始执行时固定独立快照；WorkflowExecution 固定它使用的 definition 和输入快照。后续规范编辑不改变历史快照。
- Review 的权威状态及 Action 只能有一个 owner；Workflow 状态和 Asset 生命周期是可重建投影，不把 Artifact 或 Workflow 的一次渲染当成第二个 ReviewRecord。
- Workflow 不是 Run 必需父项；Tool / Skill / Model 调用可以直接属于 Run；模型调用必须可记录计量与失败，真实供应商支持情况不在本轮推定。
- AssetVersion 的素材引用不自动推导真实尺寸/格式；Mock 图片和生成结果保留 Mock 来源，导出记录不声称有真实文件。
