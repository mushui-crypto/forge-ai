# Operation Journal 报告

Journal 持久化在 IndexedDB `operation_journal` Store，主键 `operationKey` 由作用域和 operationId 组合；唯一 `commandKey` 保证同 scope/service/operationName/idempotencyKey 只有一条命令，`scopeKey` 用于待处理查询。B03 沿用 B02 Store，不另建旁路存储。

实现接口为冻结契约的 `prepare`、`get`、`findByKey`、`listPending`、`advance`。B03 用户任务中提及的 markCommitted 等语义由严格的 expected-state `advance` 实现；失败、恢复和中止的业务判定属于 OperationRecoveryService。`advance` 对 `prepared → domain_committed → completed` 校验顺序，且只有在权威收据已写入对应领域聚合后才允许进入 `domain_committed`。无恢复协调器时拒绝 `aborted`，返回 `RECOVERY_REQUIRED`，不伪装完成或回滚。

Journal 校验全局 scope 的 `projectId: null`、targetProjectId 和允许的 ProjectService.create 目标；项目 Journal 要求 projectId 与 scope 一致。收据提交须与 Journal 的 operationId、service、operationName、idempotencyKey、payloadHash、目标项目及操作 scope 匹配。相同命令重放返回既有操作；相同 key 不同 payload 或命令输入返回 `IDEMPOTENCY_CONFLICT`。

自动化测试验证 prepare/replay/conflict、`prepared → domain_committed → completed`、收据核对及刷新持久化路径。真实 Chrome 场景实际写入并查询操作日志；刷新后 Repository 读取、重复命令结果也得到验证。

尚未实现恢复服务对所有 Journal 类型的自动重放、`recordRecovery` 回执、markFailed 业务决策和项目目录/领域多提交的一致性修复。它们明确保留给 B04，不将 IndexedDB Journal 描述为跨 Object Store 原子事务。
