# Agent Runtime 报告

## 现有能力

- Mock Runtime 继续使用现有 `MockAdapter`，作为默认选项保留。
- TokenBox 模式复用 P07 `ProviderAdapter.structured` 与 Gateway，不静默降级 Mock。
- Task、TaskRun 与 WorkflowExecution 仍由正式 Service 管理；模型无法绕开 Tool Registry 直接写 Repository。
- 计划详情、运行模式与调用详情保存在 ADR 批准的三个 v5 扩展 store。

## 本轮补齐

- 每个计划步骤按依赖和当前 TaskRun 状态推进；工具参数经 Registry 校验后才交给正式服务。
- 工具真实结果进入下一次结构化 TokenBox 请求；返回的候选步骤和参数再次校验。
- 执行恢复复用原 TaskRun、已完成步骤和成功 Tool Invocation；unknown 模型/工具调用 fail closed。
- 用户明确继续时，已知失败的模型决策会生成新的 Invocation/幂等键；不会把网络重试当作安全的模型幂等重放。
- Workflow 页创建的正式 TaskRun 会进入 Agent Runtime；运行复用关联 TaskRun，避免第二次 start 创建重复 Run。`review` 节点通过 Review Service 进入等待、审核与后续恢复。
- UI 增加调用 ID、TaskRun ID、Request ID 与用量明细，并区分真实模型和 Mock。

## 验证证据

- `scripts/p08-agent-runtime.test.mjs` 的确定性 Provider 测试验证计划校验、结果反馈、两个 Tool、项目隔离、Journal 收据恢复和 Workflow/Review 审批后单 Run 恢复。
- Chrome 中实际 TokenBox run：Task `task-ecd11a8c-4b39-4c91-8e85-c7cae8e33e2d`、TaskRun `task_run-3dc1c966-d228-443a-a400-6b91c0f3211e`。结构化计划与下一步决策均来自供应商真实返回；两个 Tool 由应用正式 Service Graph 执行。证据见 `real-tool-execution-report.md`。
- 仅前台页面推进；未引入后台 Worker。
