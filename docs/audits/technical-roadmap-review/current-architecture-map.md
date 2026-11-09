# 当前架构图谱

## 模块目录

| 路径 | 职责 | 现状 |
|---|---|---|
| `src/app/bootstrap`、`providers`、`service-access` | 初始化运行时、项目/恢复上下文、向 UI 暴露 Facade | 初始化 IndexedDB 并构建 Service Graph。 |
| `src/services/{project,canvas,asset,agent,task,workflow,review,export,recovery}` | 领域操作与事务协调 | D1–I1 的主要正式业务服务；Task / Workflow 执行仍为 Mock。 |
| `src/infrastructure/{database,repository,material,identity,concurrency}` | IndexedDB、Repository、MaterialStorage、ID、锁和 Journal | 本地浏览器运行时基础设施；不是云端数据库或队列。 |
| `src/presentation` | 领域数据到页面 View Model 的映射 | 给页面提供稳定显示模型。 |
| `src/agent` | Game Director / Task UI 与正式 Task 的交互 | Task 数据来自 Service；正式执行走 Mock。额外有 TokenBox 实验区。 |
| `src/ai` | Provider / Model / Capability Registry、浏览器适配器、AI Task UI 状态 | 仅 TokenBox；直接通过同源 API 调用，不接入正式 TaskRun 执行器。 |
| `src/phase03`、`src/phase04`、`src/execution` | 旧工作流模型、编辑器和兼容/历史逻辑 | 部分旧类型保留供编辑器、兼容显示或测试；`src/execution` Storage / Domain 未作为当前正式 Service Graph 的执行后端。 |
| `server` | Node HTTP 服务及 TokenBox Gateway | 单进程、本地优先；用量只保存在内存。 |
| `scripts` | 单元/Service 测试、浏览器回归与原型导出脚本 | `npm test` 覆盖 `scripts/*.test.mjs`；浏览器脚本单独运行。 |
| `docs/architecture`、`docs/audits`、`docs/prototypes` | 架构、验收记录、设计原型 | 有历史证据，也有大量未跟踪图像与归档文件。 |

## 当前主要调用链

正式 Mock 任务链：

```text
React App
  → ServiceProvider / ProjectProvider / RecoveryProvider
  → appRuntime（IndexedDB、Web Locks）
  → createServiceLayer / Facade
  → AgentService → 默认 MockAdapter（计划和文本 Blob）
  → TaskService / WorkflowService / Journal
  → MaterialStorage → AssetService / AssetVersion
  → ReviewService / ExportService
```

TokenBox 实验调用链：

```text
AgentWorkspace → useAiTaskManager → TokenBox Provider Adapter
  → same-origin /api/ai/* → server/tokenbox-gateway.mjs
  → TokenBox LLM 或 Image endpoint
```

第二条链会把调用结果放入组件状态和进程内用量列表；它不会调用第一条链的 `MaterialStorage`、`AssetService` 或持久化 Invocation。两条链目前只以可选 `taskId` 做松散关联，没有共同的 `TaskRun` 生命周期。

## Mock 分布与正式程度

- `src/services/shared.ts` 的 `defaultMockAdapter` 是当前正式 Service Graph 的默认执行适配器。`AgentService` 用它生成静态步骤，并用纯文本 Blob 作为产物，明确 `mock: true`。
- `src/agent/AgentWorkspace.tsx` 的普通“生成执行计划/执行”会走正式 Task Service，但内容仍由 Mock Adapter 生成。
- 同一 UI 中“实验性模型工具”单独请求 TokenBox LLM。调用前先创建一条正式 Task，但不会将 TaskRun 改为由模型执行；结果仅显示在 React state。
- `src/ai/useAiTaskManager.ts` 有图片生成方法，但当前 `src` 中无调用方；生成结果没有转成 Blob 写入 MaterialStorage。
- `src/execution/domain.ts` 有旧的 `Invocation` 类型，标记 `status: 'mock'`。此旧 Store 不在新 Service Graph 的正式路径中；当前正式路径写入 TaskRun / WorkflowExecution，不写 ModelInvocation。
- 旧 `App.tsx` 演示逻辑仍为旧社区/历史页面提供本地展示数据；项目、Agent、资产、Workflow、审核和导出主页面目前通过新的 Service / Workspace 读取正式 IndexedDB 记录。

## 架构判断

Service / Facade / Repository / Storage 边界已适合继续增量建设，不需要 Monorepo 或后端微服务。最关键的断点在 AgentService 与 AI Task Manager 之间：真实 Provider 不可注入 Agent 执行，且 ModelUsage 不写入已有 Journal / TaskRun。另一个断点是 Image API 输出没有走现有素材和资产服务。

