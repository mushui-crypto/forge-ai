# C2-R1 恢复分页

后台恢复和 `OperationRecoveryService.recoverPending` 按 `listPending` 游标逐页顺序处理。每项单独恢复，失败项保留并继续下一项；同一 operationId 使用稳定恢复 key。每页只读取 Journal，不读取 Blob 集合；恢复单项时才读取该素材。项目切换取消后可从头重复扫描，已完成项目不会重复提交。

模拟 IndexedDB 测试实际制造 120 条 domain_committed 待恢复 Canvas 导入，关闭并重开服务后恢复 120 条，确认 120 对象和 120 个不同素材。另测试一个损坏操作不会阻断独立操作。独立 Chrome 在刷新前核对 120 条 pending，刷新后确认全部 120 条 Journal completed，素材与对象 ID 各 120 个且无重复。并发恢复时 UI 的本轮计数只代表该实例实际处理的数量，不是整个队列的全局计数。
