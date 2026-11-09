# P01–P04 当前架构审查

审查基准：2026-11-08 工作区源码和现有报告；本次仅静态阅读，没有运行应用、访问浏览器存储、执行迁移或修改业务代码。已确认决策以 [Notion ADR-001 工程规范](https://app.notion.com/p/410ac9046c55814a8c55d261dbfa0485) 和 [项目主页](https://app.notion.com/p/411ac9046c5581a29b22fffd2091b287) 为准。历史浏览器结果引用 [Phase 02–04 验收](../../audits/phase-02-04/integration-audit.md)，不代表本次重新验收。

| 阶段 | 代码实际状态 | 集成差距 |
|---|---|---|
| P01 Project / Context / Asset Library | [`App.tsx`](../../../src/App.tsx) 本地定义 Project、Asset、Version 与初始数据；`forge-demo-data-v1` 保存项目、资产、导出记录，`forge-current-project` 保存选择。SoulPact 和 Ashfall 为不同项目 ID；有效旧数据加载时缺失 SoulPact 则追加。Context 是 Project 的 description/style/specs，Task 创建时复制快照。 | 组件直接持有和修改业务数据；Asset Version 嵌套在 Asset，状态/审核字段可原地更新；跨标签页保存缺少执行存储那样的冲突检查。项目 ID 在创建时使用时间戳；当前验证未系统检查全局唯一性。 |
| P02 Canvas | [`CanvasWorkspace.tsx`](../../../src/components/canvas/CanvasWorkspace.tsx) 按项目 key 保存对象数组，含图片/文字、ID、位置、group、source；生成调用 `onStartDemo` / `onFinishDemo` 创建统一 Mock TaskRun 和 Canvas Artifact；保存使用回调交给 App 创建 Asset 或追加 Version。 | 没有单独持久化的 CanvasDocument ID；`group` 是类别、非完整对象组模型；部分来源是文本与 ArtifactReference；对象 ID 使用时间戳，稳定性与冲突需加强。删除对象通过 presence/changeSet 标记，不直接删除正式资产；详见既有浏览器回归，非本次重跑。 |
| P03 Asset / Version | [`main.tsx`](../../../src/main.tsx) 的 `?phase03=1` 挂载独立 [`Phase03.tsx`](../../../src/phase03/Phase03.tsx)；SoulPact、暗影剑士、四个版本/演化/生命周期是组件内示例。 | “保存规范”和“创建新版本”是演示占位；不读写主应用 Asset 或 P04.5 原型。对比图使用同一示例图和 CSS 变化；组件内当前版本仅为 state。主应用的 Asset/Version 有真实 Mock 存储但没有独立规范、不可变历史或持久化当前指针。 |
| P04 Agent / Workflow | [`execution/domain.ts`](../../../src/execution/domain.ts) 建 Task、TaskRun、TaskPlan、ContextSnapshot；[`useAgentTasks.ts`](../../../src/agent/useAgentTasks.ts) 在统一 store 驱动 Mock 状态。Workflow 在 [`execution/workflow.ts`](../../../src/execution/workflow.ts) 桥接旧 Definition/Run，附着到 TaskRun；[`Phase04.tsx`](../../../src/phase04/Phase04.tsx) 保留编辑与运行展示。 | 直接 TaskRun 可不关联 Workflow；但 P04 人工启动 Workflow 目前由适配器创建/使用 Task 再创建 TaskRun。Agent 计划是 Mock；`relatedAssets: []`，没有正式资产/规范/版本执行快照。P04 审核内“查看版本/规范”跳到 P03 静态入口。 |

## 关键关联与数据孤岛

```mermaid
flowchart LR
  Project[App Project] --> Canvas[Canvas 对象数组]
  Project --> Task[统一 Task] --> Run[TaskRun]
  Run -->|可选| W[WorkflowRun / Phase04 快照]
  Run --> Ref[ArtifactReference] --> Asset[App Asset + 内嵌 Version]
  W --> Review[Phase04 ReviewRecord]
  P3[P03 静态示例] -.无正式 ID 关联.-> Asset
  Repo[P04.5 Asset Repository 原型] -.未被应用导入.-> Asset
```

- `Task` 是目标，`TaskRun` 是执行，`WorkflowRun.taskRunId` 是从属关联；不要因 `phase04/model.ts` 也叫 `AgentTask`/`Run` 而把旧 UI 模型当作统一主记录。
- P04 完成时 [`App.tsx`](../../../src/App.tsx) effect 根据 `outputAssetId` 建立新的 Mock Asset，并通过 `recordArtifact` 写来源；它不向现有输入资产追加版本，两个 key 的写入也非事务。
- 现有 P04.5 [`src/assets/repository.ts`](../../../src/assets/repository.ts) 提供独立存储和纯操作，但无主应用导入；其测试只证明原型函数，不证明真实页面持久化或跨域闭环。
- 代码还包含 [`src/ai`](../../../src/ai/) 与 [`server/tokenbox-gateway.mjs`](../../../server/tokenbox-gateway.mjs) 的既有真实服务适配路径。Notion 页面关于尚未接入真实模型的历史表述与现有代码不同；本次未检查密钥、配置、真实调用或在线结果，不能推断已成功使用。P04 Workflow 的生成仍为 Mock。

本审查不修改 P04.5 提案；改进与兼容判断见 [ADR 对照](./05-adr-001-compatibility.md)。
