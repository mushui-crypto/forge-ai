# 独立 Chrome 浏览器测试结果

测试由 `npm run test:browser:f1` 启动独立临时 Chrome Profile 和本地 Vite；`npm run test:browser:e1` 单独启动 E1 回归浏览器环境。结果来自实际 Chrome，不是 DOM 模拟单测。

| 项目 | 结果 | 证据 |
|---|---|---|
| A Definition 创建 | PASS | 页面创建并保存正式 Definition；`workflow-definitions.png`、`workflow-definition-edited.png` |
| B Definition 编辑 | PASS | 保存正式修订并读取 revision |
| C 跨项目复制 | PASS | SoulPact 来源复制至 Ashfall，获得新 Definition |
| D TaskRun + WorkflowExecution | PASS | 页面显示关联的正式 Execution 与 TaskRun |
| E 多步骤依赖执行 | PASS | 前置步骤完成后后继步骤可执行；服务端拒绝未满足依赖 |
| F 审核等待 | PASS | 提交审核后创建正式等待状态 |
| G 批准后恢复 | PASS | ReviewService 批准并同步 TaskRun/Execution 成功 |
| H 要求修改与驳回 | PASS | ReviewService 分别保留 `changes_requested` 历史及驳回终态 |
| I 失败与重试 | PASS | 失败保留旧 Run，重试创建新 Run/Execution |
| J 刷新恢复 | PASS | 等待审核状态刷新后从正式记录恢复；截图 `workflow-approval-refresh-restored.png` |
| K 重复启动 | PASS | 同幂等键返回相同 Execution |
| L 项目隔离 | PASS | Ashfall 不读取 SoulPact Definition；刷新仍处于当前项目 |
| M 双标签锁/revision | PASS | 两个真实标签页并发保存，同 revision 仅一个提交，另一个收到 `REVISION_CONFLICT` |
| N 旧 Workflow Key | PASS | Chrome Storage API 监控零读写 |
| O Agent→TaskRun→Asset 回归 | PASS | 独立 `npm run test:browser:e1` 输出 PASS |
| 窄屏 | PASS | 390 CSS px viewport 下文档无横向溢出；`workflow-narrow-approval.png` |

审批 UI 和执行截图：`workflow-execution-review-wait.png`、`workflow-review-approved.png`、`workflow-refresh-restored.png`。截图取自独立 Chrome Profile 的实际页面。
