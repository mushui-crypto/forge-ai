# 数据与存储清单

下表来自源码静态检索；没有读取用户浏览器存储。Key 是代码路径中的名称，不代表该用户浏览器实际已有值。

| 实体 / Key | 代码位置与作用 | 持久化 / 重复 |
|---|---|---|
| Project、Context、Asset、内嵌 Version、Export / `forge-demo-data-v1` | [`App.tsx`](../../../src/App.tsx) `loadData`、`setData`、effect | 主应用 localStorage；Project Context 在 Project 内，Asset Version 内嵌且状态可变。P03 原型、执行上下文快照与之重复。 |
| 当前项目 / `forge-current-project` | `App.tsx` | localStorage 指针；Project 内容仍在主数据 key。 |
| Canvas 对象 / `forge-canvas-v1-${projectId}` | [`CanvasWorkspace.tsx`](../../../src/components/canvas/CanvasWorkspace.tsx) `readCanvas` 和 effect | 项目隔离的数组；无独立 CanvasDocument schema/ID；相机、选择和撤销栈在内存。 |
| 旧 Agent Task / `forge-agent-tasks-v1` | [`agent/mock.ts`](../../../src/agent/mock.ts)、[`useAgentTasks.ts`](../../../src/agent/useAgentTasks.ts) | 旧任务嵌套 runs；当前 hook 读取历史并只读展示，与统一 Task/Run 语义重叠。 |
| Task、Run、Plan、Context、Workflow、Approval、ChangeSet、Artifact、日志 / `forge-execution-v1` | [`execution/domain.ts`](../../../src/execution/domain.ts)、[`execution/storage.ts`](../../../src/execution/storage.ts) | 带 schemaVersion 的统一 JSON store；字段/关联校验，预期原值检查、损坏保护；localStorage 的检查后写入不是跨标签页原子事务。 |
| 旧 Workflow Definition、Run、AgentTask / `forge-phase04-v1` | [`phase04/model.ts`](../../../src/phase04/model.ts)、[`Phase04.tsx`](../../../src/phase04/Phase04.tsx)、[`execution/legacy.ts`](../../../src/execution/legacy.ts) | 编辑器本地 store；统一 store 也持有定义和运行快照。旧历史的项目归属无法确定时适配器保留未归属；编辑器仍可写自身 key，不能概括为整个 key 永不写入。 |
| 草稿 / `forge-home-drafts` | `App.tsx` | 旧草稿只读路径；与任务提示内容可能重复。 |
| Asset / Specification / Version 原型 / `forge-assets-v2` | [`assets/repository.ts`](../../../src/assets/repository.ts)、[`migration.ts`](../../../src/assets/migration.ts) | 独立版本化资产包及纯函数，仅测试/原型调用；主应用尚不读取或写入。与 App Asset 双模型尚未解决。 |
| 迁移快照 / `forge-p045-legacy-snapshot-v1`；读取标记 / `forge-p045-asset-source-v1` | `assets/repository.ts` | 原型显式迁移、来源切换与回滚方法；当前仅内存替身测试，App 不识别标记。备份所有同源 key 可能有配额、隐私和跨标签页风险，需确定范围与保护。 |
| P03 静态资产、规范、版本、关系、生命周期 | [`Phase03.tsx`](../../../src/phase03/Phase03.tsx) | 静态数组和 React state；不持久化，不等于正式记录。 |
| P04 Human Review / Approval | `phase04/model.ts` ReviewRecord 在 legacy run snapshot；`execution/domain.ts` ApprovalRequest 在统一 store | 两套状态表示；审批已在 Workflow adapter 同步一部分状态，业务生命周期/资产版本未统一。 |
| AI 请求、结果、用量 | [`ai/useAiTaskManager.ts`](../../../src/ai/useAiTaskManager.ts) state；[`server/index.mjs`](../../../server/index.mjs) `usageLog` 内存数组和 gateway | 已有 TokenBox 服务端代码路径；实时结果在 React state、用量最多保留 100 条进程内记录，无可靠持久化或 Run 关联保证。本轮未调用服务。 |
| Community、过滤、对话框、面板、P03/P04 编辑态 | [`community/Community.tsx`](../../../src/community/Community.tsx) 等 `useState`；`phase04/model.ts` 模板数组；`phase04/artwork.ts` 和 `public/assets` 预置素材 | 内存或静态示例；部分展示和主应用 Project/Asset 内容重叠。 |

源码检索没有发现 `sessionStorage` 或 Zustand/Redux 持久化；`package.json` 无 Zustand/Redux 依赖。未发现业务域 React Context store；本次不宣称穷尽浏览器扩展、服务端外部环境或用户已有键。恢复下载文件名不是 localStorage key。测试 `scripts/` 有独立虚拟存储及浏览器档案，不能当作用户数据来源。

## 重复与冲突优先级

1. **P0：** P03 静态记录、主应用资产及 P04.5 新资产包缺少唯一权威读写路径；普通页面与回滚标记没有接线。
2. **P1：** 主应用资产版本原地更新审核字段，新版本模型要求不可变；历史状态须拆为独立生命周期/审核事件或明确兼容视图。
3. **P1：** Workflow legacy snapshot、统一 WorkflowRun 和 Approval 与 P03 生命周期并存；评论、状态和产物归属须建立单一事实与投影。
4. **P1：** 画布 source 字符串、ArtifactReference、App version `source` 与未来结构化来源存在多重表达；无法从字符串安全推断缺失 ID。
5. **P1：** Model usage 在 server 进程内，真实模型状态在 hook state；目前不能保证每次调用对应持久化 Run 或真实成本账本。
