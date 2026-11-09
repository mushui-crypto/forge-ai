# TaskRun / Workflow 联动

- WorkflowExecution 仍然是可选设施；测试中的独立审核没有 WorkflowExecution / NodeRun。
- Workflow 审核节点进入 `awaiting_review` 后创建 ReviewRecord 并由 ReviewService 同步 TaskRun 的 `awaiting_approval` 状态。
- Approve 通过正式 ReviewService 恢复节点，并完成 TaskRun / WorkflowExecution；Chrome 断言两者均为 `succeeded`。
- Reject 使独立 TaskRun 进入 `cancelled`。Request Changes 记录决策和评论，TaskRun 按当前契约继续执行；不引入新状态。
- 刷新后由正式记录重建列表和详情，状态不依赖页面内存。
