# Workflow Integration 报告

## 集成行为

- Workflow Studio 创建正式 Task 与 WorkflowExecution，并创建/链接一个正式 TaskRun。
- Workflow 启动后调用 Agent Runtime，Agent 发现已有 running TaskRun 和 WorkflowExecution 时复用它们，不创建第二个 Run。
- Agent 按 TaskStep 处理有序 Workflow 节点；WorkflowService 校验节点前置依赖。节点类型为 `review` 时，Agent 将其推进到 `awaiting_review`，创建关联 ReviewRecord 并停止。
- Review approve 将 Workflow 与 TaskRun 恢复；Agent 后续执行从已完成 TaskStep 接续。Reject 终止执行；Request Changes 将 Workflow 置为 `needs_revision`，需要通过 Workflow 再生成节点后才可推进。
- 简单 Agent 任务没有 Workflow 选择时仍直接执行，不强制走 Workflow。

## 自动验证

`scripts/p08-agent-runtime.test.mjs` 中的 Workflow 集成场景通过确定性 Mock Adapter 验证：

- 依赖图 `agent → review → agent`。
- Workflow 执行由 Agent Runtime 推进，运行到 review 节点后 TaskRun 为 `awaiting_approval`，WorkflowExecution 为 `awaiting_review`。
- Review approve 后 Agent 继续完成剩余节点。
- 最终 TaskRun / WorkflowExecution 均 succeeded，只有一个 TaskRun；幂等资产创建未重复产生版本。

现有 `scripts/p045-b04-services.test.mjs` 还验证 Review Reject、Approve、Request Changes、重复决定和恢复语义。这些是 Service 层证据，不冒充 TokenBox 真实模型 Workflow 浏览器证据。

## 限制

- 当前没有后台 Worker；Workflow/Agent 仅在前台执行中推进。
- Request Changes 需要产品/用户通过 Workflow Studio 重新生成后继续；Agent 不自行编造修改内容。
