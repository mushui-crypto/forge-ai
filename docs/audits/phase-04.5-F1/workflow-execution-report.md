# WorkflowExecution / NodeRun 报告

- 启动过程先取得正式 TaskRun，再调用 WorkflowService.start；Execution 明确关联同项目 TaskRun、Definition ID/revision 及快照。
- UI 显示 Execution 状态、TaskRun 关联、NodeRun 状态和进度。用户通过按钮显式开始、完成或失败节点；没有后台 Worker 或暗中自动推进。
- WorkflowService 服务端校验前置节点成功后才允许启动依赖节点。
- 节点终态同步 TaskStep/TaskRun；失败保持失败历史，重试创建新的 TaskRun/WorkflowExecution，不覆盖旧记录。
- 重复启动使用相同幂等键返回既有 Execution；同一 TaskRun 不会重复创建活动 WorkflowExecution。
- Chrome 实测多步骤依赖、未满足依赖阻止、顺序成功、重复启动及刷新后的审核等待恢复。
