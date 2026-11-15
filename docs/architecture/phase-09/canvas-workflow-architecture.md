# P09｜Canvas / Workflow 架构方案

状态：提案，待产品验收。P04.5 冻结域类型仍是兼容基线。

## 职责边界

```text
CanvasWorkspace / Graph Renderer
       │ 用户命令、视图投影
Canvas Facade → CanvasService → CanvasRepository
       │ Workflow command / binding adapter
Workflow Facade → WorkflowService → WorkflowRepository
       │ run / node state
TaskService + WorkflowExecution + TaskRun
       │ Provider/tool operation
Server Agent / Workflow Runtime → Adapter → TokenBox / Tool
       │ immutable material reference
AssetService / MaterialStorage → AssetVersion → Review → Export
```

UI 只处理交互、表单和呈现。端口校验、Graph conversion、Run snapshot、权限、幂等和状态迁移属于 Application/Service；Repository 只负责项目作用域、revision、事务/Journaling 和持久化完整性。前端不持有 Provider key、不直接调用 TokenBox。

## 数据所有权与模式切换

| 信息 | 唯一权威位置 | Canvas 的职责 |
|---|---|---|
| 普通素材、自由排布、文本、预览 | `CanvasDocument` / `CanvasObject` | 位置、尺寸、分组视图、素材预览 |
| 工作流节点类型、参数、端口、连线语义 | `WorkflowDefinition` 的确定 revision | 作为同一画布上的视觉投影编辑；保存经 Workflow Service |
| Workflow 节点画布位置/节点与可视对象绑定 | 当前缺少契约；最小映射扩展待 ADR | 可视布局，不包含第二份执行参数/边 |
| 运行快照、NodeRun、TaskRun、日志 | `WorkflowExecution` / `WorkflowNodeRun` / `TaskRun` | 只显示投影与命令入口 |
| 生成字节、版本和来源 | `MaterialStorage` / Asset / AssetVersion | 通过 ID/Version ID 引用与预览 |

Free ↔ Workflow 切换只改变画布视图与交互工具，不迁移/复制 CanvasObjects，也不自动把摆放关系变成执行关系。引用一个 AssetVersion 与一条 Workflow 数据边是不同关系。切换时保持现有对象位置与已保存的 Workflow Definition revision。

## Graph Adapter 与渲染器

1. `WorkflowGraphAdapter` 从已保存 `WorkflowDefinition` + Registry manifest + Canvas layout projection 得到渲染模型；反向操作只调用 Canvas/Workflow Facade 命令，不写组件 state 作为权威数据。
2. Workflow 的边由 Definition 持有。Canvas 负责显示连线、端口和错误反馈；不另写一份 edge list。
3. 节点视觉 renderer 根据 Registry manifest 选择 card/asset thumbnail/ports。资产输入外观仍可用缩略图，AI/Processing/Control/Output 则显示类型、状态和必要参数。
4. 现有 DOM/CSS 画布不替换。P09-C 先验证 SVG edge overlay 和运行中节点局部更新。只有在测得连线命中、键盘可用性、可访问性和性能明显不足时，才比较 XYFlow/React Flow 的适配成本；新库须另行批准。
5. 选中、viewport、弹层等短期 UI 状态仍在 UI；position/layout 以及 Workflow Definition 是持久数据。单节点运行不得导致整个画布重建。

## 渲染技术选型与迁移成本

仓库 `package.json` 未声明 React Flow / XYFlow / Rete。当前 DOM canvas 对象已有可用交互，但没有端口/edge layer；这不证明自绘 Graph 细节已存在。

| 选项 | 优点 | 迁移成本 / 风险 | 本阶段判断 |
|---|---|---|---|
| 现有 DOM Canvas + SVG edge/port overlay（建议先试） | 复用当前 world transform、对象 Renderer、wheel/pan/selection、缩放与持久化；SVG 天然适合箭头/曲线；无新依赖。 | 需要自己实现端口 hit testing、键盘连线、selection/z-order、viewport culling、edge virtualization 和 a11y。随图规模增大维护/性能成本上升。 | 低到中等；在 P09-C 对代表性 100/500 nodes 测试。 |
| XYFlow / React Flow | React 节点/Handle/Edge 心智成熟，内建常见连接、selection、viewport/control affordance；快速验证交互。 | 需把当前 `CanvasObjectView`、world CSS transform、camera、层级/撤销与包的 `nodes/edges/viewport` 状态做单向 adapter；双选区/拖拽和 pointer gesture 易冲突；自定义 Material preview、local save/recovery、节点虚拟化需要适配；升级与 bundle 要评估。中到高。 | 不默认采用。只有 spike 显示低 adapter 成本且图性能/a11y 高于 SVG 才单独批准。 |
| Rete.js | 明确 dataflow editor 插件与 socket/data semantics，适合复杂处理器网络。 | 偏 editor/engine 插件式架构，需新增 editor state/plugin lifecycle、React integration 和 Worker/runtime bridge；与已存在 WorkflowService/Execution 的领域容易重复，保存/undo/history 还需 adapter。高。 | 当前需求没有证明其额外引擎价值，不选。 |

任何 renderer 仅负责投影/输入手势，不能成为 Workflow Definition 或执行 Runtime 的第二权威来源。P09-C 技术 spike 需记录 100/500 node pan/zoom/connect 的 frame time、构建体积、键盘/a11y、object mapping 工作量后再决策。

## Workflow 转换与执行

`WorkflowDefinition` 是可复用工件，与 CanvasDocument ID 和位置解耦。Canvas workflow view 关联 `workflowDefinitionId + revision`；执行前由统一 Service 验证 Definition、Registry 能力、输入 AssetVersion 权限和执行范围。创建现有 `WorkflowExecution` 时固化 Definition revision、Registry/节点参数、依赖计划、输入版本及 context；之后编辑 Definition 不影响它。

- 完整执行：全部可达执行节点，按拓扑顺序调度。
- 指定节点及依赖：对目标节点取祖先闭包，再仅执行该集合。
- 单节点执行：允许已完成且 AssetVersion 固定的输入，或选中依赖分支；缺输入时在队列前验证并给出错误。
- `reference` 边只用于引用/可视关系，不加入拓扑排序；`data` 与 `dependency` 均为有向执行先后关系，其中 data 还传递数据引用。
- `WorkflowExecution` 是一次工作流运行；`WorkflowNodeRun` 是一个节点的状态/尝试；`TaskRun` 继续作为用户意图/Agent 上层任务执行的既有状态事实。不能把 P09 重新建成第三种 Run。

Local Mode 复用 Local Service Graph 做确定性 Mock 验收；Server Mode 的执行必须由后端 API/Service + durable Job/Worker 承担，调用相同领域接口，不依赖 React 组件存活。

## 不在本阶段落实

本方案不冻结任何 P09 新 API、不迁移 DB、不创建 Graph Repository、不引入节点库、不提供视频/音频/3D 编辑器、不实现动态脚本和循环节点。需批准的契约决策见 [risks-and-decisions.md](risks-and-decisions.md)。

## R1 修订基线

以下 R1 合同取代初稿中的单 Workflow 视图、未确定的绑定、queued 新枚举和“把运行范围放入 Definition”建议：

- [绑定与 Definition v2](graph-contract.md)：多 Workflow/多 Canvas，固定 revision；Data 隐含依赖；v1 只读适配。
- [执行状态与恢复](execution-design.md)：专属 TaskRun、终态重试新 Run、同一 worker/queue 扩展、不可变 executionPlan。
- [API 与角色权限](server-api-gap.md)：保留 Admin 非 Editor 的现有策略；项目作用域、幂等与字段投影。
- [隐私、资产与保留](asset-integration.md)：不可变固定版本、引用保护、敏感信息分级。

P09-B 顺序：批准五份 ADR → 双版本 reader/validator 与 fixtures → executionPlan/queue 追加迁移方案复核 → start/scope/idempotency API → deterministic tool scheduler → checkpoint/fencing/恢复 → 权限/脱敏与 PG 集成验收。P09-C 可在 reader/Binding 合同冻结后并行；真实 Provider、Review/Export 完整闭环按 D/E 阶段。

新增验收：多画布布局独立；多 Definition 同画布；删除/复制/升级 binding 生命周期；v1 原始 hash 不变；未知 Registry 只读保留；Data 环与 Reference 环区别；终态 retry 创建新 IDs；三种 Provider 发送阶段故障；过期 lease 拒绝旧 worker 提交；Owner/Admin/Editor/Viewer 正反权限；跨项目 cursor/版本/收据拒绝；敏感字段不进入响应；引用素材阻止清理。以上是待实施测试，无运行通过声明。

五份 ADR 均已于 2026-11-11 批准；B01 实现结果见 b01-implementation.md，Canvas 集成仍待后续阶段。保留天数、部署配额数值待产品/运维确认，不自行设定。
