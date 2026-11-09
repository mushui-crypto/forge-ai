# Review 与审批输出流程

## 审核对象

ReviewService.open 校验同项目 TaskRun，以及可选 WorkflowExecution / NodeRun 的归属；目标 Asset 与 Version 必须共同为空或共同有效，并与执行上下文快照匹配。Review 保存内容快照，Action 不可变。`decide` 支持 `approve`、`request_changes` 和 `reject`；重放相同幂等命令不会追加第二个 Action。

## 批准并产出版本

1. 持项目锁并准备 ReviewOperation / 根 Journal，固定审批输入、输出、目标资产及规范快照。
2. 验证目标版本仍在 TaskRun 上下文中、Asset revision 未变化；核对 MaterialMetadata 与实际输出元数据。
3. 通过 MaterialStorage 写入不可逆 PinReceipt。
4. 由 AssetService 依据 ReviewOperation 的 operationId 追加 AssetVersion，并由 AssetRepository 写 AssetOperationReceipt。AssetVersion、资产指针及资产收据在单资产事务内提交。
5. Review 聚合以同一原子提交写入 ReviewRecord 决策状态、ApprovalAction 和 `decision_recorded` 操作状态。
6. 若有关联 Workflow，按该审核结果同步 NodeRun/Execution 和父 TaskRun；最后完成根 Journal。

以上步骤跨多个存储事务，不构成整体原子提交。每阶段以权威收据恢复，失败保留已 pin 素材和已创建版本，不回滚或重复创建。

## 退回与拒绝

`request_changes` 不创建 AssetVersion；Action 与 Review 状态以一次聚合提交持久化，Workflow 进入 needs_revision，原 NodeRun 以 cancelled 保留。后续重新审核应创建新的 ReviewRecord。`reject` 不创建输出版本，也保持历史决策可查。

## 验证结果

自动化覆盖先退回、再新建审核并批准、幂等重放仅生成一个 ApprovalAction 和一个新 AssetVersion。真实 Chrome 注入“资产已提交、Journal 尚未完成”，刷新后恢复；最终 Review 为 approved、Action 数为 1、Journal 为 completed、素材字节可读且 Version 数仅增加一次。
