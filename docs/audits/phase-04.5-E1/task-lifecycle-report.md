# Task / TaskRun 生命周期

| 操作 | 正式处理 | 验证结果 |
|---|---|---|
| 创建任务 | AgentService.submitIntent 持久化 Task / Plan | 计划进入 awaiting_confirmation |
| 确认计划 | TaskService.confirmPlan | 产生 confirmed Plan；执行后创建 Run |
| 执行 | AgentService.executePlan / TaskService | TaskRun 步骤、日志、状态和 artifactRefs 持久化 |
| 取消计划 / Run | TaskService / AgentService 状态命令 | 取消计划不会创建 Run；Run 取消保留记录 |
| 暂停 / 恢复 | TaskService.controlRun | 依照当前正式状态校验转换 |
| 失败重试 | AgentService 创建新执行实例 | 旧失败 Run 保留，新 Run number 递增 |
| 刷新恢复 | OperationRecoveryService + 相同 runNumber 的执行键 | 正在运行的 TaskRun 原位续跑，不创建第二个 Run |

服务测试验证失败 Run 后重试只产生一个成功 AssetVersion。页面通过历史折叠区展示各次执行和错误。
