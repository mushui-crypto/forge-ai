# Agent / Task 恢复

Agent 页面初始化和刷新时，通过 Recovery Facade 查询当前项目待恢复操作并逐页调用正式恢复命令。失败会显示剩余待处理数量与可重试状态，Journal 不会由页面删除。

如果 TaskRun 已创建且状态仍为 running，Hook 读取正式 TaskRecord，复用原 Task ID、Run number 和稳定执行幂等键继续 Mock 执行。AgentService 在重入时跳过已完成步骤，继续未完成步骤；成功产物根据正式收据读取，防止重复创建 AssetVersion。

真实 Chrome 注入页面刷新前的 running TaskRun，并验证刷新后原 Run 成功、Run 数量仍为 1。Canvas 后续关联失败和恢复通过 Canvas C3-R1 的独立真实 Chrome 注入测试覆盖。
