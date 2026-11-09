# UI 数据依赖审查

| 页面 | 当前数据来源和状态 | Mock / 旧依赖 | 目标入口及接线顺序 |
|---|---|---|---|
| Project / Dashboard | `App.tsx` 的 Data React state；`forge-demo-data-v1`、`forge-current-project` | 初始项目与资产 | Project Facade；首批 |
| Context | App 项目字段及 execution context snapshot | 旧任务快照与 mock 初始值 | Project / Task Facade；Project 后 |
| Creation / Agent | `useAgentTasks`、`forge-execution-v1` 和旧 Agent 数据 | `agent/mock.ts`，模拟任务及执行 | Agent / Task Service；Asset 后 |
| Canvas | `CanvasWorkspace` 对象 state、`forge-canvas-v1-*` | 静态素材、模拟生成及本地 ID | Canvas / Asset Facade；Context 后 |
| Asset | App 资产数组、版本与 `forge-demo-data-v1`；Phase03 为独立本地状态 | 本地版本和审核字段 | Asset Facade；Canvas 后 |
| Workflow | Phase04 store `forge-phase04-v1` + execution store | 节点/模板初始数据和模拟运行 | Workflow / Task Facade；Agent 后 |
| Review | App 的版本状态、旧任务 approvals；Phase04 内部审核 UI | 本地审核状态与样本 | Review Facade；Workflow 后 |
| Export | App 的 exports 数组及旧执行构建投影 | 模拟构建、没有真实文件 | 待正式 Build/Export Service；Review 后 |

选择、缩放、拖动、面板开关及弹窗是 UI 交互状态；项目、资产、版本、Run、Workflow 和 Review 为领域状态。现有各页面均尚未切换 Service，详情及动作不能据新服务数据推断。Phase03 独立原型保持独立状态。
