# Review PostgreSQL Repository Validation

## 已修复

- Review 创建/更新校验同 Project TaskRun、WorkflowExecution、NodeRun；NodeRun 必须属于该 Execution，Execution 必须关联相同 TaskRun。
- Asset 与 Version 必须成对，目标必须匹配 TaskRun context snapshot，并确认真实 AssetVersion 属于该 Project/Asset。既存 Review 可保留同一不可变历史引用。
- `approved`、`changes_requested`、`rejected` 不允许通过普通 `save()` 写入，只能调用 `commitDecision()`。
- `commitDecision()` 在一个事务内锁定 Review，并提交决策 Operation `decision_recorded → completed`、Review 状态及 ApprovalAction。相同幂等请求重放；同一 Review 的冲突决策被行锁和 revision 拒绝。
- 普通 `recordAction()` 只接受原样幂等重放，不能把状态和 Action 分开提交。
- Workflow transition 和输出 Version 在决策提交时校验项目/TaskRun/Review 目标关系。

## PostgreSQL 测试

真实 PG 集成覆盖：缺失 TaskRun/Workflow、错误 Version、真实跨 Project Asset/Version、非法状态写入、决策成功与幂等重放、不同 payload 冲突、并发 approve/reject 仅一方成功、状态/Action/Operation 全事务回滚、归档后 Review/Action/Operation 可读及 Asset 删除后引用可追溯。

结果：真实 PostgreSQL 集成通过；完整自动化套件 3 次各 184/184 通过。

## 尚未覆盖

- `ApprovalAction.actorId` 仍来自调用层；身份认证和 Project Role 授权未实现，不能视为已授权 actor。
- 邮件通知、工作队列和 Review UI/API 未接入。
