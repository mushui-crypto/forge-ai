# Operation Recovery 报告

## 恢复机制

OperationRecoveryService 读取 Journal 和各 Repository / MaterialStorage 的权威收据，不从 UI 状态推测提交情况。`inspectOperation` 列出目标及收据证据；`recoverOperation` / `retryOperation` 按冻结输入调用确定性 Service 命令；`recoverPending` 按当前 scope 扫描并逐项返回结果；`resolveOperation` 提供 recover 或 abort。无法确认的操作留在 Journal 并返回 `RECOVERY_REQUIRED`。

恢复使用原 operationId、幂等键和 payloadHash。子命令若已有匹配权威收据但 Journal 仍为 prepared，会依据该收据推进 `domain_committed → completed`，不会再次生成 ID 或资产版本。AssetOperationReceipt 优先于页面状态；PinReceipt 和 ReviewOperation 也作为恢复证据。

## 可恢复/禁止中止的边界

| 中断点 | 处理 |
|---|---|
| Journal prepared，尚无领域收据 | 确定性重放；仅在确认无提交证据时允许带幂等键显式 abort |
| Project 聚合已写、目录或 Journal 未完成 | 原创建 operation 重放，校验目录/项目收据和 targetProjectId |
| Material pin 已提交、Version 未提交 | 重试同一 Asset/Review 操作；保留 pinned 素材 |
| AssetVersion/AssetReceipt 已提交，Journal 未完成 | 从权威资产收据读取原结果，推进 Journal，不创建第二版本 |
| WorkflowExecution 已提交、TaskRun 未关联/同步 | 查 Workflow 收据并执行幂等链接/状态同步；不重复建 Execution |
| Review Action/决定已提交、根 Journal 未推进 | 按 ReviewOperation / AssetReceipt 续跑，保持一个 Action 和一个输出版本 |
| 记录缺失、payload 不匹配或未知操作 | 保留所有记录，返回恢复错误；不猜测、不静默修复 |

abort 再次读取 Journal，检查目标 Repository 收据、AssetOperationReceipt 和 MaterialPinReceipt；有任何不可逆提交证据时拒绝中止并要求向前恢复。只对无提交证据的 prepared 命令写入 aborted 状态。abort 本身按 actor 和幂等键重放；不同键冲突。

## 测试证据与原子性声明

fake-indexeddb 自动化注入 Project、Task Plan、Workflow Start/Transition、Material Pin、AssetVersion 和 Review 提交边界，并在关闭/重开数据库后恢复；覆盖 12 个 B04 专项测试。真实 Chrome 验证 Review 输出提交后刷新恢复。IndexedDB 单事务只保证事务自身原子性；其余跨 Repository/MaterialStorage 操作使用 Journal、收据和前向恢复，不能宣称数据库级跨事务原子。

已知未实现：未知 operationName 的通用人工修复 UI、批量恢复的分页/后台调度、跨设备备份恢复，以及浏览器数据库整体被清除后的素材恢复。服务会保留证据并拒绝伪造完成状态。
