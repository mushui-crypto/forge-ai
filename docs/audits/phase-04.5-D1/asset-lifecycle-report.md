# D1 Asset 生命周期最终验收

## 历史引用与活动引用

已存在的 Canvas、Task / TaskRun、终态 Review 记录可保留被永久删除 Asset 的历史标识和不可变快照。允许修改历史记录中与来源/目标快照无关的合法字段；不回建 Asset。新 Canvas Asset 引用、新 Task 执行上下文、新 WorkflowExecution 输入和新 Review 活动目标仍需验证 Asset / Version 存在和项目归属。

## 永久删除流程

1. AssetService 在项目锁内读取垃圾箱 Asset、校验 Revision，并准备幂等根 Journal。
2. AssetRepository 在项目级写事务读取 Task、WorkflowExecution、ReviewRecord、Journal、Asset、Canvas Document，校验活动引用、状态一致性和结构完整性；然后在同事务删除 Asset 聚合及 AssetVersion，并提交独立删除收据。
3. MaterialStorage 在单独事务再次扫描全局引用；只有删除 Journal/收据完整、Asset 已删除且无活动引用时，才删除 pinned Blob、Metadata、PinReceipt，并提交幂等清理收据。
4. OperationRecoveryService 使用原始操作 ID 和稳定子操作键向前恢复。跨 Repository 不宣称原子。
5. 记录损坏、引用检查失败、项目锁丢失或恢复状态不明确时拒绝继续并保留诊断记录。

## Workflow 活动保护

- `running`、`paused`、`pending`、`awaiting_review`、`needs_revision` 等非终态 Workflow 若快照引用目标资产，则阻止永久删除。
- Workflow 与父 TaskRun 状态映射不一致时返回 `RECOVERY_REQUIRED`，不依据 UI 状态放行。
- 有待恢复的 Workflow Start/Transition 操作时保护其执行快照引用。
- 已终结 Workflow 不因纯历史快照阻止删除。
- 同项目读取；其他项目 Workflow 不参与当前项目资产的活动保护。

## 故障矩阵

自动化测试分别在以下点注入故障，并确认重试不重复破坏性操作：根 Journal 准备后、Asset/Version 事务后、根 Journal domain commit 后、素材事务前、素材删除事务内 Blob/Metadata/PinReceipt 子步骤、素材事务提交后、最终 Journal 完成前。素材事务内注入会让整个 IndexedDB 事务回滚；事务提交后的故障通过收据重放恢复。真实 Chrome 另验证 Asset 删除提交后刷新并恢复。

## 垃圾箱 UI

单项永久删除提供原生确认。批量清空逐项调用正式 Service，某项失败不阻断其他项；展示成功/失败数量、具体阻止原因与重试入口。失败项继续留在垃圾箱。修复了列表刷新清空失败提示的问题。

## 验收

自动化 150/150 通过；Typecheck、Lint、Build 通过。真实 Chrome A–L 全部 PASS。详细证据见 `browser-test-results.md`。
