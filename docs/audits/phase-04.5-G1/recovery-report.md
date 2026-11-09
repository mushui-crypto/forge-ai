# Review 恢复报告

Review 页面启动时通过 Recovery Facade 查询当前项目 Operation Journal，使用 cursor 分页处理 ReviewService 的 `open` / `decide` 操作，并调用 OperationRecoveryService。项目切换会重新执行项目作用域查询。

自动恢复错误在页面显示为 alert；用户可以刷新以重试同一持久化操作。恢复使用原 operation ID 和服务端保存的幂等输入，不创建新的 ReviewRecord、ApprovalAction 或 AssetVersion。

真实 Chrome 验证了刷新后的正式记录恢复、审批结果及来源关联；自动化 Service 测试覆盖 Review / Workflow 中断恢复、提交后关联失败和重复恢复。浏览器测试没有将测试注入描述成自然磁盘故障。
