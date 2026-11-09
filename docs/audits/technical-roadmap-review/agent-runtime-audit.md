# Agent Runtime 审查

## 正式 Task 的真实执行行为

- `AgentService.captureContext()` 读取当前项目、上下文、游戏规格及选定资产版本，生成项目作用域的上下文快照。
- `AgentService.plan()` 调用注入的 `MockAdapter.createPlan()`，保存用户可确认的 TaskPlan；运行时默认为 `defaultMockAdapter`。
- `AgentService.executePlan()` 创建正式 TaskRun，然后调用 `MockAdapter.execute()`。当前默认实现生成描述步骤的文本 Blob，并将其以 `mock: true` 写入 MaterialStorage，再创建 Asset / AssetVersion。
- TaskRun 的步骤状态、日志、关联 Workflow 和恢复记录是正式持久数据；内容生成本身是 Mock。

## 用户意图与 TokenBox LLM

当前正式 Task 不是由 LLM 解析意图。`src/services/shared.ts` 的 `createPlan()` 仅将意图截取后嵌入步骤标题，`execute()` 根据输入拼接文本。`src/agent/AgentWorkspace.tsx` 的实验区会先通过 `onCreate()` 建一条正式 Task，再调用 `ai.stream()` 或 `ai.generateStructured()`，把 `taskId` 发给 Gateway；它没有确认 Plan 后启动 TaskRun，也没有将 LLM 输出转换成正式 Plan、Asset Specification 或 Run Step。

UI 展示的“结构化摘要” Schema 是 `title/summary/nextSteps`，不是游戏资产 Specification。`generateImage()` 虽在 Hook 内存在，但在当前 `src` 代码中没有调用方。

## 计划逐项核对

| 能力 | 状态 | 证据与边界 |
|---|---|---|
| 用户意图解析 | 未接入 LLM | AgentService 使用固定 MockAdapter；真实 LLM 只能在独立实验区输出文本/摘要。 |
| 结构化 Task Plan | Mock 已持久化 | TaskPlan / 用户确认存在；计划内容来自固定的三步 Mock，不是模型生成和校验。 |
| 根据结果决策下一步 | 未实现 | Mock 执行只生成一次 Blob，再把 TaskStep 顺序标成成功；不读取模型输出决定分支。 |
| Tool Calling | 未实现 | Gateway 的工具能力关闭；无 Tool Registry/Dispatcher/授权策略。 |
| Skill / MCP | 未开始 | 没有对应执行模块或 MCP 客户端。 |
| Context | 基础已实现 | Task 创建和 Run 均保存项目/资产快照；TokenBox Hook 拼接的上下文最多 4,000 字符，独立于正式 Run Context。 |
| 多步执行 | Mock 状态流已实现 | Workflow NodeRun / TaskStep 可持久化、审核、恢复；还没有多次模型调用和动态依赖执行器。 |
| 中断 / 恢复 / 重试 | Mock 已实现 | Task / Workflow 状态与 Journal/Recovery 可恢复；`useFormalAgentTasks` 自动继续 running Run 时再次执行 MockAdapter。真实上游请求没有可恢复执行记录。 |
| Human-in-the-loop | 业务记录已实现 | ReviewRecord、批准/修改/拒绝、Workflow 暂停与重试有本地验收记录；不是等待模型工具副作用的运行时协调器。 |
| Agent ↔ Workflow | Mock 整合 | Agent 可基于已选 Workflow Definition 建 WorkflowExecution；当前仍由 AgentService 的 Mock 产物完成并推进 NodeRun。 |

## 判断

P04 的正式业务数据闭环和 Mock Runtime 已验收；P08 的真正 Agent Orchestration 尚未开始。保留现有 AgentService / WorkflowService 的状态、审核与恢复能力，在其后注入模型执行接口即可；无需重做任务存储、Review 或 Recovery。

