# FORGE AI Phase 02–04 跨阶段联动验收报告

**日期：** 2026-11-08  
**结果：** 未通过完整端到端验收；Phase 02 和 Phase 04 的局部 Mock 流程通过，Phase 03 与主项目数据未联通。  
**环境：** 本地 Vite + 本地 API 服务、Chrome 无头浏览器、1440×1000、隔离浏览器档案。全部执行均使用 Mock；没有调用真实模型服务。

## 结论摘要

在主应用的 Ashfall 项目中，已实际跑通两段可持久化的 Mock 流程：

1. Canvas 创建 Mock Task/TaskRun 和结果对象；结果对象关联 Canvas Artifact，保存后形成 Asset/Version，并保留 TaskRun、Canvas Object 与 AssetVersion 的引用。刷新后 8 个 Canvas 对象仍可读取。
2. Agent 创建项目范围内的 Task/TaskRun，关联可选 WorkflowRun；Workflow 执行到 Human Review，批准后状态变为 succeeded，并产生一个带 ArtifactReference 的 Mock 资产。刷新后任务、运行、审核和资产关系仍在。

但两段流程彼此独立。Phase 03 通过 `?phase03=1` 运行独立演示原型，使用硬编码的 SoulPact「暗影剑士」和 4 个静态版本；“保存规范”明确提示未保存，“创建新版本”明确提示尚未接入。主应用项目数据中没有 SoulPact，正式资产模型也没有独立的 AssetSpecification。因此，本轮未能完成要求的 **SoulPact Canvas → Asset Specification → V1.0–V1.3 → Agent → Workflow → Review → 正式资产** 连续生产流程。按验收分级，这是 **P0 集成阻断**，不是页面加载故障。

## 实际数据关系

```mermaid
flowchart TD
  P[Project：Ashfall / Mech Frontier / Forest Tales]
  P --> C[CanvasDocument：按项目 localStorage 保存]
  C --> CO[CanvasObject：图片 / 文本 / 结果对象]
  CO --> GT[Mock Task + TaskRun]
  GT --> CA[Canvas ArtifactReference]
  CA --> A[主应用 Asset]
  A --> AV[主应用 Version：版本号、状态、来源、图片]
  P --> T[统一 Task]
  T --> R[统一 TaskRun]
  R --> W[可选 WorkflowRun]
  W --> H[Workflow 快照内的 ReviewRecord]
  R --> AR[ArtifactReference]
  AR --> A
  X[Phase 03 独立原型：SoulPact / 暗影剑士 / 静态 V1.0–V1.3] -.未共享存储或 ID.-> A
```

Phase 04 的桥接通过 `taskRunId` 和 `projectId` 关联统一 TaskRun/WorkflowRun；审批同步到父 TaskRun，批准后能够保存 Mock 资产。Phase 03 没有写入主应用的 `forge-demo-data-v1`，也没有关联主应用 Asset ID。

## 状态流转（浏览器实测）

```mermaid
stateDiagram-v2
  [*] --> planning: Agent 建立计划
  planning --> awaiting_approval: 等待用户确认
  awaiting_approval --> running: 确认并开始
  running --> awaiting_approval: Workflow 到达 Human Review
  awaiting_approval --> running: 批准并继续
  running --> succeeded: Workflow 完成
```

这条 P04 流转及资产引用通过浏览器验证。Workflow 执行由预设 Mock 节点和演示图像驱动；它证明前端状态与关联能联动，不证明真实 AI 生成或生产导出。

## 分阶段验收

| 阶段 | 结果 | 证据与范围 |
|---|---|---|
| Phase 02 Canvas | 部分通过 | Canvas 加载 7 个预置对象；Mock 生成后新增对象，TaskRun 与对象关联；保存为资产后有 Asset/Version 引用；整页刷新后读取 8 个对象。既有浏览器回归另覆盖 Canvas Task、资产来源、撤销/重做和损坏存储保护。 |
| Phase 03 Asset / Version | 不通过（核心数据操作未实现） | 六个视图可打开；浏览器确认规范保存和创建版本均为 no-op。静态版本、比较、演化和生命周期不能代表主应用真实资产数据。 |
| Phase 04 Agent / Workflow / Review | 局部通过 | 7 节点模板可编辑副本；Agent 创建项目范围 Task/TaskRun 并关联 WorkflowRun；人工批准改变执行状态并产生关联资产；刷新后恢复。节点依赖、执行状态与历史另由模型测试和现有 P05 浏览器回归覆盖。 |
| 跨阶段 SoulPact 全流程 | 未通过 | 主项目种子没有 SoulPact；Phase 03 硬编码演示没有共享资产/规范/版本存储，无法从 Canvas 的正式资产继续版本迭代并带入 Agent。 |
| 视觉一致性 | 部分通过 | 深色专业工作台、橙青强调色的总体方向一致；应用实际使用的 root 色值与已定义 Design Token 不同，Phase 03 是隔离的原型外壳。详见 P2 问题。 |

## 问题与修复范围

问题分级、证据和建议见 [issue-list.md](./issue-list.md)。本轮只修正验收脚本中针对 Canvas 路由错误等待 `.app-shell` 的断言；未更改产品数据模型或业务规则。跨阶段接通需统一 Asset/AssetVersion/AssetSpecification，并把 Phase 03 接入主项目数据源，属于数据模型与页面架构调整，按本任务约束先报告方案，不在本轮擅自迁移。

## 截图

关键截图位于 [`screenshots/`](./screenshots/)：

- [Canvas 初始画布](./screenshots/01-p02-canvas.png)、[Mock 结果](./screenshots/02-p02-canvas-result.png)、[保存资产对话框](./screenshots/03-p02-save-asset.png)、[保存后资产关联](./screenshots/04-p02-asset-saved.png)、[刷新恢复](./screenshots/05-p02-canvas-restored.png)
- [Phase 03 资产详情](./screenshots/06-p03-asset-detail.png)、[规范页](./screenshots/07-p03-asset-specification.png)、[规范未保存](./screenshots/08-p03-spec-save-noop.png)、[静态版本历史](./screenshots/09-p03-version-history.png)、[创建版本未接入](./screenshots/10-p03-version-create-noop.png)、[比较](./screenshots/11-p03-version-comparison.png)、[演化](./screenshots/12-p03-lineage.png)、[生命周期](./screenshots/13-p03-lifecycle.png)
- [Workflow 模板](./screenshots/14-p04-workflow-templates.png)、[编辑器](./screenshots/15-p04-workflow-studio.png)、[Agent 计划](./screenshots/16-p04-agent-plan.png)、[执行中](./screenshots/17-p04-workflow-running.png)、[人工审核](./screenshots/18-p04-human-review.png)、[批准后的 Workflow](./screenshots/19-p04-workflow-completed.png)、[最终资产详情](./screenshots/20-p04-final-asset-detail.png)、[刷新恢复](./screenshots/21-p04-refresh-restored.png)

自动化细项及命令结果见 [test-results.md](./test-results.md)；跨页面实体清单见 [data-consistency.md](./data-consistency.md)。
