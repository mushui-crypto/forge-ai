# 审核决策流程

Chrome 验收结果：

| 决策 | ReviewRecord | TaskRun / Workflow | 资产版本 |
|---|---|---|---|
| Approve（含 Workflow 审核节点） | `approved`，记录 1 条 ApprovalAction | TaskRun 与 WorkflowExecution 均 `succeeded` | 基于执行快照追加一个正式 AssetVersion |
| Reject（独立 TaskRun） | `rejected`，记录 1 条 ApprovalAction | TaskRun `cancelled` | 不创建版本 |
| Request Changes（独立 TaskRun） | `changes_requested`，记录 1 条 ApprovalAction | 当前契约下 TaskRun 继续 `running`，并记录修改意见 | 不创建版本 |

相同 payload 的重复请求复用原操作；不同决策并发时只能有一个决策被提交，另一个安全失败。双标签真实 Chrome 测试检查最终仅一条 ApprovalAction。

Approve 的资产输出从不可变 TaskRun context snapshot 获得，不接受页面临时伪造的素材地址，也不修改旧 AssetVersion。
