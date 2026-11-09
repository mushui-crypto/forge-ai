# P05｜Task / Run / Workflow 执行架构

审查基线：2026-11-08。本文件先记录代码现状；下方方案只有在代码和验收完成后才代表实际实现。

## 现状关系

```mermaid
flowchart TD
 P["Project：App 内 state / forge-demo-data-v1"] --> A["Asset：versions 内嵌，source 文本"]
 P --> C["Canvas：forge-canvas-v1-项目 ID"]
 P --> T["Agent Task：forge-agent-tasks-v1"]
 T --> R["TaskRun：内嵌在 Task.runs"]
 R --> S["TaskStep 与字符串日志"]
 C -->|"origin.objectId"| T
 C -->|"保存时 source 文本"| A
 W["Phase 04：forge-phase04-v1"] --> D["Definition / Node / Edge"]
 W --> WR["旧 Workflow Run / NodeRun"]
 W --> WT["旧 AgentTask"]
 WT -->|"workflowRunId（可选）"| WR
 WR -->|"outputAssetId（可选）"| A
```

Agent Task 的上下文和规格内嵌；Run 没有 projectId、taskId、step ID，也不关联 WorkflowRun。Phase 04 的旧 Run 不带 projectId，只有部分旧 AgentTask 带 projectId；不能把无可验证关联的旧 Run 指派给当前项目。AssetVersion 由资产 ID + number 组合定位，当前 source 是非结构化字符串。Canvas 对象以项目 key 隔离，画布撤销历史为内存快照，撤销副本不撤销已保存资产。

## 现状状态流转

```mermaid
stateDiagram-v2
 [*] --> planning
 planning --> ready: 模拟规划完成
 planning --> cancelled
 ready --> running: 确认并创建 Run
 ready --> cancelled
 running --> paused
 paused --> running
 running --> succeeded
 running --> failed
 running --> cancelled
 paused --> cancelled
 failed --> running: 旧实现就地重试
 failed --> cancelled
```

Phase 04 独立使用 `Queued / Running / Paused / Waiting for Review / Needs Revision / Completed / Failed / Cancelled`；`retryNode` 可把失败或取消的旧 Run 直接改回 Running。旧运行定时器只在 Phase 04 组件挂载时推进，离开后停止；Agent 定时器在 App 层推进。当前进入高级 Workflow 会创建或切换 SoulPact，违背本阶段项目隔离要求。

## 存储与冲突清单

| Key / 状态 | 现状与风险 |
| --- | --- |
| `forge-agent-tasks-v1` | 独立版本任务存储；任务和 Run 状态重复；失败重试覆盖同一 Run；跨标签无冲突处理。 |
| `forge-phase04-v1` | 独立定义、任务、Run 与审核；历史 Run 缺项目和 TaskRun 外键；校验失败暂停写入；只挂载时运行。 |
| `forge-demo-data-v1` | Project / Asset / Version / 导出字符串；版本没有稳定独立 ID，来源任务用字符串；旧数据需保留。 |
| `forge-current-project` | 当前选择；高级 Workflow 效应会强制切换。 |
| `forge-canvas-v1-{projectId}` | 画布对象数组；对象数据、结果应用与资产追加分开保存，缺跨存储事务；撤销栈不持久化。 |
| `forge-home-drafts` | 只读旧草稿；不属于任务运行数据。 |
| `forge-workflow-{projectId}` | 仅见旧架构文档，当前 `src` 未检出读写；不应删除或假定当前使用。 |

重复来源包括 Agent 与 Phase 04 的 Task、Run、步骤、状态、日志、审批及定时器；项目切换、无项目外键历史、重试覆盖、字符串来源、部分跨页面状态和故障恢复均可能产生不一致。`npm test` 基线 7 项通过，但现有测试不覆盖跨两种 Run 关联、项目隔离及旧历史归属。

## 增量兼容方案

1. 新增版本化统一存储与领域命令，Task、TaskRun、WorkflowRun 分离；新执行只写新 key，不修改旧 key 或批量迁移。旧 Agent / Phase 04 历史由校验后的只读适配器投影；缺少项目归属或父运行的旧记录标为未关联，不凭当前项目猜测。若以后需要持久迁移，先设计备份、校验、回滚和兼容，并按项目规则另行确认。
2. 新 Task 状态由计划与最新有效 Run 计算；转换校验集中在领域层。重试创建新 Run 并保留失败历史，取消和成功不可复活。直连 Tool 与可选 Workflow 共用 TaskRun；Workflow 变化通过统一命令同步所属 Run。
3. Phase 04 编辑器保留定义、节点、连线和历史读取；新增执行通过明确适配接入当前项目。仅在能保证保存与恢复的前提下关联现有运行；任何遗失或不确定字段不得伪造。画布和资产以显式 ID 关联运行，记录应用与撤销语义，避免字符串解析作为唯一外键。
4. 独立存储校验版本、状态、关联和 ID；损坏或未知版本禁写并保留原始值；提供导出原始记录与恢复入口；明确失败、重复事件和跨标签冲突行为。
5. 先加模型与兼容测试，再接现有页面，最后运行类型、lint、单元、构建和浏览器验收。旧高级 Workflow、任务、画布、资产与浏览器数据应作为回归对象。

## P05 实际模型与关系

新的 `src/execution/domain.ts` 为 Task、TaskPlan、ContextSnapshot、TaskRun、TaskStep、WorkflowDefinition、WorkflowRun、ApprovalRequest、ChangeSet、ArtifactReference、BuildResult、Invocation、RunLog 和 ExecutionEvent 定义独立类型。任务本身不冗余持久化派生状态；`taskStatus` 根据计划阶段和最新 Run 推导。Task 的多个 Run 保留顺序与各自的运行号，TaskRun 内含步骤及日志，WorkflowRun 的 `taskRunId` 指回父运行。所有新执行记录均带项目 ID。

```mermaid
flowchart TD
 Project --> Task
 Task --> ContextSnapshot
 Task --> TaskPlan
 Task -->|"1 对多"| TaskRun
 TaskRun --> TaskStep
 TaskRun --> RunLog
 TaskRun --> Invocation
 TaskRun --> ApprovalRequest
 TaskRun --> ChangeSet
 TaskRun --> BuildResult
 TaskRun -->|"可选"| WorkflowRun
 WorkflowDefinition --> WorkflowRun
 WorkflowRun --> NodeExecution
 TaskRun --> ArtifactReference
 ArtifactReference --> AssetVersion
 ArtifactReference --> CanvasObject
```

WorkflowDefinition 以项目、旧定义 ID 与版本形成作用域，保留旧节点和连线的不可变定义快照；WorkflowRun 额外保存 Phase 04 执行快照，用适配器与父 TaskRun 同步。运行时注入的项目上下文只修改运行快照，不改已保存定义。当前 Mock 一次 TaskRun 最多关联一个 WorkflowRun；直接任务不需要 Workflow。

AssetVersion 暂以现有 `assetId:版本号` 作为兼容引用，旧资产结构不迁移。画布应用演示副本时写入 ArtifactReference 与 ChangeSet；撤销、删除和重做同步画布对象存在状态与变更事件，已保存资产保留。已有版本的自由文本来源不会被自动推断为可信外键。跨画布、资产和统一任务仍使用不同 localStorage 键，不具备原子事务，存储配额或页面异常时可能需要人工核对。

## P05 状态与命令

```mermaid
stateDiagram-v2
 [*] --> planning: 创建任务
 planning --> awaitingApproval: 计划就绪
 planning --> cancelled: 取消计划
 awaitingApproval --> running: 确认并创建 Run
 awaitingApproval --> cancelled: 取消计划
 running --> paused: 暂停
 paused --> running: 继续
 running --> awaitingApproval: Workflow 人工审核
 awaitingApproval --> running: 批准或重新生成
 running --> completed: 模拟成功
 running --> failed: 模拟失败
 running --> cancelled: 取消运行
 paused --> cancelled: 取消运行
 failed --> running: 新建重试 Run
```

图中失败后的箭头表示**新建另一个 Run**，不是复活失败 Run。Phase 04 的失败节点重试同样创建新的 TaskRun 和 WorkflowRun；原失败快照保留。取消与成功的 Run 不可恢复为 running。Workflow 的人工审核映射为 WorkflowRun `paused` 与 TaskRun `awaiting_approval`，不伪造实际人工执行或费用。`draft`、`queued` 和部分 Run 的预备状态已在类型中保留，当前 Demo 尚未提供所有对应独立入口。

新页面通过领域命令创建、规划、确认、暂停、继续、取消、重试及关联产物，不直接改写运行状态。事件记录创建、审批、执行、Workflow 和产物/变更动作；重复的状态命令及相同产物关联会被拒绝或去重。本地 Mock Tool 调用有记录；没有实际模型调用，ModelInvocation 类型目前无记录。

## 兼容、恢复与项目隔离

- `forge-execution-v1` 是新增统一存储，写入前校验版本、ID、项目与引用、状态和旧引擎快照。损坏、未知版本或跨标签发现不同内容时暂停写入；统一任务错误提示提供下载原始值与重新读取入口。重新读取会丢弃本页尚未保存的更改。比较当前内容和 `storage` 事件可避免常见的跨标签覆盖，但 localStorage 不提供真正的原子 CAS 或多键事务。
- `forge-agent-tasks-v1` 只读投影为历史，不自动迁移或改写。用户可明确选择使用当前项目上下文从旧记录创建新任务，新任务记 `legacySourceId`；旧任务及其旧 Run 原样保留。旧项目已不存在时在 Dashboard 单列显示，不猜测归属。
- `forge-phase04-v1` 的历史运行只读；能从唯一旧任务确认且项目仍存在时显示该项目，否则标为项目归属未确认。新 WorkflowRun 只写入 `forge-execution-v1`。用户在高级编辑器显式创建或保存旧格式定义时，仍会更新 `forge-phase04-v1` 的定义和选择字段，但不会迁移或更改旧 Run / Task 历史；旧定义是共享模板，不是新建项目专属持久化定义。损坏、空字符串及显式未知版本暂停写入，并可下载原始记录或重新读取。
- 高级编辑器沿用当前项目，不创建或切换 SoulPact 项目。旧模板可能仍含示例参数，运行快照中的 Project Context 与输入使用当前项目。完成的预置工作流素材按所属项目保存，并关联 TaskRun；它不代表真实模型生成。
- `forge-demo-data-v1`、`forge-canvas-v1-{projectId}` 等现有格式没有做批量迁移；画布旧结果和旧资产只能显示原来源文本，不能推断不存在的可信关联。

## 页面覆盖与剩余工作

创作、项目概览、上下文、默认 Workflow、Phase 04 新运行、画布、资产详情、审核和导出读取同一份新增执行状态。审核显示关联 Run 的待确认模拟变更；导出展示运行、模拟构建及关联产物数量，不生成文件。Phase 04 旧运行的详情与输入输出可读，旧运行不允许原地继续、取消或重试；从其定义重新执行会创建新的统一任务和运行。节点编辑、连线、撤销和重做保留。

原有折叠资产创作演示和画布「演示生成」按钮保留既有操作；新触发的演示会登记统一 TaskRun，结果及后续资产版本使用显式引用。用户主动点击演示运行即视为确认本地 Mock，未调用模型。画布模拟运行在离开画布或刷新中断时取消，不会声称完成。历史旧产物不追溯伪造引用。本阶段仍未完成真正的跨页面全局原子提交。

其他待完善项：本地多键事务、真正的跨标签原子并发控制、旧记录的可审计迁移方案、统一 WorkflowDefinition 的项目专属编辑持久化、多个 WorkflowRun 串并行、真实文件与快照、构建及回滚、服务端持久化和真实 Agent/Provider。当前版本只提供模拟数据与前端运行，不接真实模型、后端或支付。手工画布对象的删除/撤销仅在画布打开且统一存储可写时记录关系变化；跨标签或外部直接修改旧 key 不会自动重算关系。


## 验证记录

- `npm test` 与 `npm run test`：23 项通过，覆盖新旧状态机、直接执行、多 Run 与重试、取消终态、Workflow 双向关联、审批、项目隔离、旧记录归属、画布引用/撤销、损坏和并发写入保护。
- `npm run test:browser`：通过，覆盖创作、试玩、版本、失败重试、刷新、画布与资产来源、撤销重做和弹窗。
- `npm run test:browser:p05`：通过，覆盖高级编辑器节点、连线、撤销重做，当前项目保持、离开页面后运行、审核与产物关联、旧 Workflow 历史只读和旧任务原始数据保留、旧版演示触发统一任务、损坏数据保护。
- 类型检查、Lint 和生产构建通过；构建主 JS 包大于 500 kB，Vite 有体积提示。测试使用临时浏览器配置，不读取用户现有浏览器数据。

## 主要修改文件

- `src/execution/domain.ts`：统一类型、状态命令、事件、Mock Run、产物与画布关联。
- `src/execution/storage.ts`、`src/execution/legacy.ts`、`src/execution/workflow.ts`、`src/execution/view.ts`：校验与并发保护、旧记录只读映射、Phase 04 运行适配和界面兼容投影。
- `src/agent/useAgentTasks.ts`、`src/agent/AgentWorkspace.tsx`、`src/agent/mock.ts`：统一状态所有者、界面命令、旧任务读取与恢复。
- `src/phase04/Phase04.tsx`、`src/App.tsx`、`src/components/canvas/CanvasWorkspace.tsx`：当前项目的高级编辑与运行、页面关联、画布及资产来源。
- `scripts/execution-domain.test.mjs`、`scripts/p05-browser.mjs`、`scripts/agent-browser.mjs`：领域与浏览器回归；`scripts/export-agent-native-figma.mjs` 保持此前原型导出命令兼容新存储。
- `package.json`、`README.md` 和本目录文档：测试命令、运行说明与架构记录。旧格式数据未批量迁移。
