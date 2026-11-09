# Phase 02–04 数据一致性检查

## 当前实体与存储

| 实体 | 当前来源 / localStorage | ID 与关联方式 | 验收结论 |
|---|---|---|---|
| Project | `forge-demo-data-v1`；当前项目指针另存于 `forge-current-project` | 主应用项目 ID 为 `ashfall`、`mech`、`forest`；执行记录通过 `projectId` 关联 | P02/P04 以 Ashfall 实测项目隔离；SoulPact 不在主项目数据中。 |
| CanvasDocument | `forge-canvas-v1-${projectId}` | 以 Project ID 分 key，数据是 CanvasObject 数组 | 浏览器刷新后保存与恢复通过；没有单独 CanvasDocument ID 或 schema version。 |
| CanvasObject | 同 Canvas Document | 有对象 `id`；结果对象可在 ArtifactReference 中以 `canvasObjectId` 关联 | Mock 结果 ID 可追溯 TaskRun；图层类别 `group` 不是独立 Group 实体。 |
| Asset | `forge-demo-data-v1` | `id`、所属 `project` | Canvas 保存及 P04 批准后都能在主应用创建资产；主应用和 P03 数据源不一致。 |
| AssetVersion | 内嵌在主应用 Asset 的 `versions[]` | `number` + source/status/image 等；没有独立 `id` 字段。ArtifactReference 使用形如 `${assetId}:${number}` 的派生标识 | 追加版本的主应用存储路径存在；P03 的四个版本并非真实记录。 |
| AssetSpecification | 无主存储实体；P03 组件内使用 state | 无稳定 ID / Asset 外键；目标规格为硬编码展示值 | 不满足独立于实际文件的规范模型。 |
| AgentTask / TaskPlan / TaskRun | `forge-execution-v1` | `projectId`；Task 有 `runIds/latestRunId`，Run 有 `taskId` | Agent 操作经统一 execution store；刷新保持。旧数据 `forge-agent-tasks-v1` 单独只读适配。 |
| WorkflowDefinition / WorkflowRun | Phase 04 legacy `forge-phase04-v1`；统一关联副本在 `forge-execution-v1` | WorkflowRun `projectId + taskRunId`；保存 definition/run snapshot 和 legacy IDs | 新 WorkflowRun 关联 TaskRun；状态同步和刷新恢复通过。旧数据原始 key 保留。 |
| ReviewRecord / Approval | 详细评审在 WorkflowRun legacy snapshot `reviews`；统一 store 有 Approval 状态 | Review 记录关联 workflow/node run；Approval 关联 `taskRunId/projectId` | 实测批准会推进 Workflow 与 TaskRun；信息跨两个表示保存，需避免未来分叉。 |
| ArtifactReference | `forge-execution-v1` | `projectId/taskId/taskRunId`，可选 `assetId/assetVersionId/canvasObjectId` | P02 与 P04 的资产引用均经浏览器读回；重复写入幂等性另有单元测试。 |

相关遗留/辅助 Key：`forge-agent-tasks-v1`（旧 Agent task）、`forge-phase04-v1`（旧 Workflow Definition/Run）、`forge-current-project`、`forge-home-drafts`。恢复原始损坏记录的下载入口及不覆盖旧 key 的行为由现有测试覆盖。

## 当前关系图

```mermaid
erDiagram
  PROJECT ||--o{ CANVAS_DOCUMENT : has
  CANVAS_DOCUMENT ||--o{ CANVAS_OBJECT : contains
  PROJECT ||--o{ TASK : scopes
  PROJECT ||--o{ WORKFLOW_RUN : scopes
  TASK ||--o{ TASK_PLAN : plans
  TASK ||--o{ TASK_RUN : executes
  TASK_RUN ||--o{ WORKFLOW_RUN : optionally_contains
  TASK_RUN ||--o{ ARTIFACT_REFERENCE : produces
  WORKFLOW_RUN ||--o{ REVIEW_RECORD : records
  PROJECT ||--o{ ASSET : owns
  ASSET ||--o{ ASSET_VERSION : embeds_today
  WORKFLOW_DEFINITION ||--o{ WORKFLOW_RUN : executes
  ARTIFACT_REFERENCE }o--o| CANVAS_OBJECT : references
  ARTIFACT_REFERENCE }o--o| ASSET_VERSION : references
```

关系图中的 Project → Task → TaskRun → WorkflowRun → Review/Artifact 链在 Phase 04 Mock 路径有实际验证；Canvas → Artifact → AssetVersion 也在 Ashfall Mock 路径验证。Phase 03 的实体没有接入此图。

## 重复数据与冲突

1. **规范与版本冲突：** Phase 03 界面展示 SoulPact 暗影剑士、目标规格和 V1.0–V1.3；主应用只保存项目资产及内嵌版本。两者没有共享 ID，页面显示值不可作为主资产数据。
2. **项目上下文冲突：** Phase 03 显示 SoulPact，但进入主应用 Workflow 时选中的 Project 仍为 Ashfall；P04 创建的 Task/Run 均按 Ashfall 归属。不能以任务文本中提到 SoulPact 代替正确 projectId。
3. **审核状态双写：** 详细 ReviewRecord/评论在旧 WorkflowRun snapshot；统一 Approval 只表达待审/批准等状态。必须继续以同一操作更新双方，否则历史与资产状态可能分叉。
4. **版本 ID 表达不一致：** 主应用 Version 用数组序号表达版本，ArtifactReference 另造 `${assetId}:${number}` 字符串。若版本重排、导入或并发追加，外部引用不够稳固。
5. **状态展示层不一致：** P03 生命周期记录只在本次组件 state；主应用 Asset Version status 又是另一字段；Workflow Review 通过 legacy snapshot 更新。它们不是一个有事件历史的生命周期流。

## 数据保留与安全结果

当前运行保持既有 key：`forge-demo-data-v1`、`forge-execution-v1`、`forge-phase04-v1`、`forge-agent-tasks-v1` 均未被本次审计脚本迁移或清理。单元和 P05 浏览器回归验证了坏数据原始值保留、旧 Phase 04 历史可读、未知/无项目归属记录不猜测、执行存储无效时展示恢复入口。P02 Canvas 单独保存；本轮只验证有效数据刷新恢复，未独立触发 Canvas 损坏数据恢复流程。

## 建议的数据契约方向

在接通 Phase 03 前，先确定 `AssetSpecification` 的独立存储、`AssetVersion.id` 和不可变历史、ReviewRecord 的统一 owner，以及 Project/Canvas/TaskRun/WorkflowRun/Asset 的外键规则。然后用只读 Adapter 兼容现有 `forge-demo-data-v1` 与 `forge-phase04-v1`，不要原地改写历史 key。此建议不等同于本轮执行的数据迁移。
