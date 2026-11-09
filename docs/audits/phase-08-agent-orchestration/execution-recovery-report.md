# Execution Recovery 报告

- TaskRun 是执行状态唯一权威；扩展 Run Detail 仅存模式与不可变计划快照。
- TokenBox Run 刷新不自动重放；pending 模型调用会标成 outcome_unknown。用户明确恢复时，Agent 复用原 Run、已成功的 Tool Invocation 和步骤状态。
- 已知模型失败可以通过显式继续创建新尝试 ID；不把模型调用当作安全幂等重放。
- Tool 参数先经计划校验，再在执行边界经 Registry 校验；跨项目输入由正式项目服务拒绝。
- Agent 扩展行与 Journal command receipt 在同一 IDB 事务写入。注入 receipt 后中断并通过 operation recovery 向前恢复的 P08 服务测试通过。
- Workflow Review 将 TaskRun 置为 awaiting_approval；批准后执行在同一 TaskRun 中继续。多步骤 Workflow 的节点依赖由 WorkflowService 检查。
- 本地操作、Tool Create、Review 与 Workflow 都是多个受 Journal 保护的提交阶段，绝不把跨 Repository 操作描述为原子事务。
- 真实模型请求不自动重试；可能重复收费的外部操作保持人工决策边界。

细节与测试矩阵见 `recovery-and-idempotency-report.md`。
