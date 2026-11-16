# D03-E04 Proposal 人工审核契约

基线 `f374d6919279a2b72e02d07bd6ba99417fa57da8`，E03 合并后 main CI 成功。Migration 025 已提供决策、操作者和时间。决策结果通过既有 command_receipts 重放，审计通过既有 security_audit_events 保存。没有新增迁移。拒绝原因属于可选项，首版未接入。

| 路由（相对 Proposal 详情） | 请求与结果 |
|---|---|
| GET `/review` | owner/editor 读取 enabled、审核状态、冲突、当前 Draft Version 和决策人／时间。 |
| POST `/apply` | 请求体只接受 `expectedDraftVersion`，沿用 CSRF 和 Idempotency-Key。事务成功后返回 Proposal ID、Applied、决策人／时间、Draft Version 和 replayed。 |
| POST `/reject` | 空请求体，沿用 CSRF 和 Idempotency-Key。成功返回 Rejected、审计信息及 replayed，Draft Version 为 null。 |

状态 Pending 由 decision NULL 表示。Applied、Rejected 为不可逆的人工决策。Stale 为读取时计算的状态，保留拒绝入口。关闭 Fixture 时审核写端点不可用。读取继续遵循既有字段权限。

采纳验证当前正式 Plan 和 Brief 版本，并比较草稿中的任务和 Brief 与固定快照。保留独立编辑的计划标题。服务端验证 E03 成功收据、重新解释已保存差异并核对 before/after、依赖和受影响任务，使用 D03-A 规则验证整份草稿。仅为新增任务分配 ID，同时映射新任务间依赖。提案历史保留原有别名。结果草稿内的固定 Workflow 引用均需存在、同项目、未归档。这个检查没有启动 Runtime Preflight。

版本冲突、已决策和 Workflow 归档返回明确的 `PROPOSAL_DRAFT_VERSION`、`PROPOSAL_ALREADY_DECIDED`、`PROPOSAL_STALE_VERSION`、`PROPOSAL_STALE_DRAFT` 或 `PROPOSAL_STALE_WORKFLOW`。无效差异返回 `PROPOSAL_INVALID`。
