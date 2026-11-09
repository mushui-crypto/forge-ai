# P01–P09 实施状态矩阵

审查基准：2026-11-09 本地工作区。状态按用户给定的 P01–P09 口径评估，不改写路线。GitHub `main` 当前仍是较早的单体 Demo；表中代码大多尚未上传。

| 阶段 | 状态 | 已有实际代码 | 未完成与依赖 |
|---|---|---|---|
| P01 Product Foundation | 已完成 | 产品目的与交互原则见 [`PRODUCT.md`](../../../PRODUCT.md)；项目领域由 `ProjectService`、项目 Repository 和 Service Access 管理。D1–I1 使用项目作用域、明确命令和正式数据。 | 此结论限于当前本地工作区。GitHub `main` 仍以 `src/App.tsx` 内演示数据为主，待上传后重新验收。 |
| P02 Infinite Canvas | 部分完成 | [`CanvasWorkspace.tsx`](../../../src/components/canvas/CanvasWorkspace.tsx) 保留画布编辑；`CanvasService`、Canvas Repository 与素材引用服务化；C2/C3/R1/R2 和 I1 报告记录画布到 Agent 的来源、恢复与回归。 | 无限画布大规模对象性能、长时编辑、跨设备同步及视口持久化没有可复核验收；Canvas 不应直接依赖 Provider。依赖 P05 的执行和产物关联接口。 |
| P03 Asset Management | 已完成 | [`asset-service.ts`](../../../src/services/asset/asset-service.ts) 管理资产规格、版本、软删除/恢复和永久删除；[`material-storage.ts`](../../../src/infrastructure/material/material-storage.ts) 管理 Blob、校验、引用、固定与清理；D1–I1 报告含版本、存储和导出验收。 | 已完成的是本地浏览器存储和 Service 语义。真实模型图片仍未进入该链路；云端文件存储不在本阶段现状中。P09 复用现有服务即可。 |
| P04 Agent & Workflow | 已完成 | [`agent-service.ts`](../../../src/services/agent/agent-service.ts)、TaskService、WorkflowService、ReviewService 形成可持久化 Mock TaskRun / WorkflowExecution / Review；I1 报告记录简单与复杂流程、审核、恢复、重试、导出及项目隔离。 | “已完成”仅指已验收的 Mock 业务基线。真实 Agent Runtime、模型决策和 Tool 执行归 P08；不要把 Mock 成功表示成真实生成。 |
| P05 Data & Runtime Foundation | 部分完成 | [`services/index.ts`](../../../src/services/index.ts) 构建 Service Graph；[`runtime.ts`](../../../src/app/bootstrap/runtime.ts) 连接 IndexedDB；Repository、OperationJournal、OperationRecoveryService、TaskRun、WorkflowExecution、上下文快照和状态命令已存在。历史 I1 记录 `168/168` 自动化测试及浏览器验收。 | 正式 Service 数据模型没有持久化 ModelInvocation。真实请求不能与 TaskRun、WorkflowExecution、恢复日志形成统一可审计记录；没有真实用量成本和错误终态。依赖 P06 的调用边界与 P07 的请求结果。 |
| P06 Architecture & Design System | 部分完成 | [`facades.ts`](../../../src/app/service-access/facades.ts) 隔离 Repository；`ProjectProvider` / `RecoveryProvider` 依赖 Facade；`src/design-system/`、shadcn 风格 UI 组件已落地。Provider 访问经同源 Node API，密钥不进入 `VITE_`。 | Agent UI 通过 `useAiTaskManager` 直接发起实验性 AI 请求，与正式 `AgentService` / TaskRun / Journal 分离；`src/ai/registry.ts` 只有 TokenBox 实现，不能在业务层注入统一的模型执行端口。P07 实施前应只补最小应用服务边界。 |
| P07 Model Integration | 部分完成 | [`registry.ts`](../../../src/ai/registry.ts)、[`tokenbox-adapter.ts`](../../../src/ai/tokenbox-adapter.ts)、[`useAiTaskManager.ts`](../../../src/ai/useAiTaskManager.ts)、[`tokenbox-gateway.mjs`](../../../server/tokenbox-gateway.mjs) 已实现 LLM / Image 分离配置、同源路由、流式、结构化响应、图片端点、超时/取消和进程内用量记录；Gateway 测试用模拟上游覆盖请求映射。 | 没有真实 LLM / Image 生成证据；ModelUsage 不等于持久 ModelInvocation；图片输出未接 MaterialStorage / AssetService；没有多 Provider 切换、统一错误类型、重试策略、费用或速率限制。必须先核实此前误发 Key 的轮换状态。 |
| P08 Agent Orchestration | 未开始 | 有正式 Task / ContextSnapshot / Plan / Review / Workflow 数据；有独立 TokenBox 对话工具实验区。 | 正式执行仍调用默认 `MockAdapter`。没有真实意图解析成 Asset Specification、模型驱动计划、模型工具调用执行器、Skill、MCP、多步动态决策或一个可恢复的跨请求 Agent Runtime。依赖 P05/P06/P07。 |
| P09 Production Pipeline | 未开始 | Mock 生产流程可复用 `MaterialStorage → AssetService → AssetVersion → Review / Export`；I1 的真实是本地 Service、浏览器存储与下载记录，不是模型生成。 | 真实 `LLM → Asset Specification → Image Generation → MaterialStorage → AssetService → AssetVersion → Review → Export` 尚未接通。没有真实生成资产落库、审核、版本与导出证据。依赖 P05–P08，复用 D1–I1 服务。 |

## 验收证据口径

- 本地测试目录有 22 个 `scripts/*.test.mjs` 文件、168 个测试声明；TokenBox Gateway 文件包含 10 个模拟上游测试。
- [`I1 regression-report.md`](../phase-04.5-I1/regression-report.md) 与 [`I1 implementation-report.md`](../phase-04.5-I1/implementation-report.md) 记录 2026-11-09 的历史 168/168、typecheck、lint、build 和浏览器 PASS。
- 这些是**已有报告证据**；本次没有运行任何检查。GitHub 当前提交的 CI 状态接口返回空 `statuses`，而远程 `main` 未包含上述新代码或测试。

