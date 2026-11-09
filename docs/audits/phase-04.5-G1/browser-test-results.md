# G1 真实 Chrome 验收

日期：2026-11-09。由 `npm run test:browser:g1` 启动独立临时 Chrome Profile 和本地 Vite；Profile 在测试结束后清理。Chrome 使用真实 IndexedDB、Web Locks、页面刷新及两个真实标签页。记录通过页面截图和正式 Service 查询交叉核对。

| 场景 | 结果 | 证据 |
|---|---|---|
| A 待审核列表 | PASS | `review-pending.png`；正式 ReviewService 当前项目记录 |
| B 审核详情与来源 | PASS | G1 Chrome 详情；展示 Task、TaskRun、Workflow / Node、Asset / Version 和执行快照来源 |
| C Approve | PASS | `review-approved.png`；正式记录与动作历史 |
| D Reject | PASS | ReviewRecord 为 `rejected`，TaskRun 为 `cancelled` |
| E Request Changes | PASS | ReviewRecord 为 `changes_requested`，保留动作和评论；TaskRun 按契约继续 |
| F Workflow 审核等待 | PASS | 创建正式 WorkflowExecution，NodeRun `awaiting_review` 后展示审核记录 |
| G 批准后恢复 | PASS | Chrome 查询 TaskRun / WorkflowExecution 均 `succeeded` |
| H 独立 TaskRun 审核 | PASS | Reject / Request Changes 两项不关联 WorkflowExecution |
| I AssetVersion | PASS | 审批将资产版本数从 1 增至 2；原版本保留 |
| J 幂等与竞争 | PASS | 同 payload 审批重放不增加版本或动作；两个 Chrome 标签对同一 ReviewRecord 同时作出不同决策，恰有一个提交且仅一条动作记录 |
| K 刷新与恢复 | PASS | 刷新后重新读取正式 ReviewRecord、详情和动作；截图 `review-approved.png` |
| L 项目隔离 | PASS | `review-project-isolated.png`；切换 Ashfall 后显示项目空状态，不出现 SoulPact 审核 |
| M 已删除 Asset 历史追溯 | PASS | Chrome 先终结关联任务、永久删除资产，再从 Review 页面打开历史记录并显示“已永久删除”；截图 `review-deleted-asset-history.png` |
| N 双标签保护 | PASS | G1 两个真实 Chrome 标签并发审核，只有单一决策落库；F1 双标签 revision/Web Lock 冲突回归也通过 |
| O 旧 Review Mock Key | PASS | Chrome 监视所有 localStorage 读写；没有匹配 Review / Approval / Execution 的旧业务 Key |
| P E1 / F1 / D1 回归 | PASS | `npm run test:browser:e1`、`npm run test:browser:f1`、`npm run test:browser:d1` 均通过 |
| 窄屏 | PASS | 390px viewport 的 document 无横向溢出；截图 `review-narrow.png` |
| 键盘焦点 | PASS | 真实 Chrome 中 Tab 导航后活动控件匹配 `:focus-visible` |

## 截图

本目录包含待审核、通过、已删除资产历史追溯、窄屏和 Ashfall 隔离五张来自独立 Chrome 的截图。

## 边界

Chrome 的 Agent 执行器为本地 Mock Runtime。G1 没有连接真实 AI Provider。Chrome 故障/并发场景通过有意的测试输入构造，不代表真实磁盘故障。
