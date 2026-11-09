# Canvas / Asset 引用一致性

`CanvasObject.references` 保存 `{assetId, versionId}`，两个 ID 由正式资产操作收据确定，同项目任务输出及版本所属资产在写入前校验。重复添加同一引用不会重复；添加新版本保留旧版本，same-key / different-payload 返回 `IDEMPOTENCY_CONFLICT`。

删除仅被 Asset 来源引用、未被 Task 引用的对象，不删除 Asset 和版本，已自动化验证。现存规则仍阻止删除被 Task 引用的来源对象，因此 Agent 来源对象的删除场景没有完全满足本轮目标；不能把拒绝删除解释成已验证删除后资产保留。
