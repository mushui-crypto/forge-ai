# I1 端到端矩阵

最终状态：全部矩阵项 PASS（2026-11-09）。正式链路使用真实 Chrome + IndexedDB / Web Locks + Service Facade；既有 D1–H1 浏览器脚本作为独立补充，不能代替新增跨模块同项目链路。

| ID | 场景 | 关键断言 |
|---|---|---|
| A | SoulPact/Ashfall 简单创作 | 正式建项目→Agent 独立 Task→Mock Run→正式 Asset→Canvas 关联→独立 Review TaskRun→审批版本→original/ZIP |
| B | 两项目复杂创作 | Agent 选择正式 Workflow，多步骤依赖、显式推进、审核等待、批准及后继节点、最终版本交付 |
| C | Reject/Request Changes | TaskRun/Workflow/NodeRun 同步，修改后追加节点尝试/新审核，不覆盖历史 |
| D | 刷新/重复恢复 | 原 Task/Run/Asset/版本/动作/Export ID 与数量不变 |
| E | 两标签/锁/revision | 同 key 相同结果，竞争 revision 仅一次提交，超时不执行 callback |
| F | IndexedDB/Quota/损坏素材 | 显式测试注入，拒绝无效文件，保留 Journal/诊断 |
| G | 审核中断→导出 | 决策域提交后刷新，原操作恢复，恰好一个审核版本和动作 |
| H | 导出中断→下载 | 原根刷新恢复，manifest 与实际字节一致，无重复文件 |
| I | 来源删除 | Canvas 来源删除后历史保留；正式 Asset 删除后历史导出可读 |
| J | 项目隔离 | Project/Canvas/Task/Workflow/Review/Asset/Export 正式记录与拒绝跨项目查询 |
| K | UI/UX | 加载/空/执行/等待/失败/恢复/版本/下载、390px 与键盘 |
| L | 旧路径 | 正式模块无旧 Mock 读写，保留 Dashboard/Community 与历史工具 |

简单创作的独立生成 Run 已成功后，审核使用新建、指向其产物的正式审核 TaskRun。不得把已成功 Run 重新变为 awaiting_approval。此规则来自既有状态机，不修改契约。


## 实际结果

A/B：各在 SoulPact 与 Ashfall 完整执行一次简单链路和一次批准交付的复杂链路。C：两项目分别执行三种审核决定，Request Changes 追加 NodeRun；失败重试另建 Run/Execution，保留失败记录。D–J：同一 I1 Chrome Profile 内执行故障注入、刷新、重复恢复、双标签及六类资源的双向跨项目拒绝。K：实际页面访问和既有专项 UI 回归。L：Storage 监视与消费者扫描。

机器证据 e2e-final-evidence.json 包含两项目正式 ID、版本、TaskRun、Review Action、Export File ID 和摘要，所有 PASS 来自实际命令或断言；不使用静态 Mock 业务记录填充结果。
