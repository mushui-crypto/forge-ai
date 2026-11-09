# Agent → TaskRun → Workflow 流程

## Agent 与 TaskRun

AgentService 通过 Project、Canvas、Asset 服务构造不可变执行上下文，资产引用需明确给出 Version ID。Agent 创建 Task/Plan、确认计划和启动 TaskRun 时委托 TaskService。Mock Adapter 接收 intent、步骤标题、上下文快照及 Workflow 标记，并返回 Mock Blob；素材保存及资产版本提交委托 AssetService。简单任务可不选 Workflow，自动化测试已覆盖直接执行并完成 TaskRun。

## 可选 Workflow

Workflow Definition 属项目且与 Execution 分离。执行启动时固定 Definition revision/snapshot、TaskRun 和 Context Snapshot；TaskRun 可不关联 Workflow，同一 TaskRun 最多一个活动 Execution。节点状态变化由 WorkflowService 验证并持久化。暂停/恢复/取消会通过 TaskService 更新 TaskRun；进入 `awaiting_review` 会把 TaskRun 同步为 `awaiting_approval`；Review 决定经 `prepareReviewTransition` 将审核结果投影到对应 NodeRun/Execution，并将 TaskRun 恢复为 `running` 或按拒绝终止。退回后旧 NodeRun 保留为 cancelled；明确执行 regenerate 会追加新的 NodeRun attempt，不覆盖历史。

中断处理分阶段推进 Execution、TaskRun 和 Journal。即使 Execution 已提交而父 Run 状态未同步，恢复可重放父状态更新；不能重复创建 Execution 或覆盖 NodeRun。

## 验收边界

- 自动化通过：Mock Agent 直接运行、计划确认、TaskRun/Workflow 关联、Workflow start 中断恢复、进入审核节点时 TaskRun 状态同步及该同步中断恢复、暂停/恢复同步、审核退回后节点重生成及历史保留。
- 独立 Chrome 通过：真实 Service Graph 创建 Workflow、Review，刷新后恢复审核输出和 Workflow 状态。
- Mock Adapter 不代表真实模型调用；无模型请求、工具执行或成本记录。
- 当前 Agent 的一键 Mock 执行是演示级编排。需要人工审核的完整流程由 Workflow/Review Service 命令驱动；真实 Chrome 验收在批准后显式完成剩余 TaskStep 并调用受控 `finishRun`，最终 TaskRun 为 `succeeded`。B04 未把该流程接入页面，也未提供后台 Worker/异步调度器。
