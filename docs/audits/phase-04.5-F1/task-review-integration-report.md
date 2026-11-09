# TaskRun / Review 协作报告

- 创建 Workflow 执行前正式创建 Task、确认计划并启动 TaskRun；Definition 的执行快照关联正式 TaskRun。
- 进入审核节点时创建正式 ReviewRecord，并同步 TaskRun 为 `awaiting_approval`、WorkflowExecution 为等待审核状态。
- 批准后 Workflow 恢复；全部节点完成时 WorkflowExecution 与 TaskRun、TaskStep 同步成功。
- 要求修改保留 ReviewRecord 历史并将 Workflow 标记为需修改；显式 regenerate 命令恢复执行状态。
- 驳回保留 ReviewRecord，取消 WorkflowExecution、TaskRun 和相应步骤。
- 批准操作仍由现有 ReviewService 幂等操作承接，未重复创建资产版本；F1 不包含 Review 页面全面接线。
- 独立 Chrome 验证通过、要求修改和驳回；审核等待时刷新页面仍恢复正式状态。
