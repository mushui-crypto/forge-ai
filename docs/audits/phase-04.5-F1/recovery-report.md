# 恢复与异常处理报告

- Workflow 页面初始化时按当前项目查询并处理现有 Recovery Service 可识别的待恢复操作；恢复不阻塞首屏加载，状态在页面呈现。
- Start、NodeRun 推进、控制和 Review 协作沿用 Journal、稳定子操作 ID、幂等收据、项目 Web Lock、Guard 与 revision。
- 项目切换后重新读取目标项目 Definition、Execution、TaskRun、Review 和恢复状态。
- TaskRun 与 WorkflowExecution 跨 Repository 步骤采用现有向前恢复；不声称跨事务原子。
- 发生锁冲突、revision 冲突或存储错误时显示错误/可重试信息，不把未知状态标记为成功。
- 真实 Chrome 覆盖重复启动、同项目双标签并发保存及 revision 冲突；已通过。完整 Repository 故障矩阵由现有 Service 自动化测试覆盖。
- 未实现也未宣称后台 Worker 或用户关闭浏览器期间的后台推进；用户重新进入后依正式持久化记录恢复状态。
