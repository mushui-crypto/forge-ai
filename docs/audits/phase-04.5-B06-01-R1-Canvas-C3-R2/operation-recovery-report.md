# Agent 结果恢复与诊断

Agent 结果的 Canvas 根 Journal 在 Asset 写入之前准备，记录 Task/Run、Document/来源对象 ID、Agent 资产命令类别与幂等键、结果模式和稳定 output ID。资产 ID 与版本 ID 在恢复时从原 AssetOperationReceipt 读取，不靠页面内存推断，不重复执行 Agent。

成功 Run：验证 Task/Run、正式 Asset receipt 和 AssetVersion artifact 后，将版本加入仍存在的来源对象 references；生成模式同时写入带 TaskRun provenance 的独立结果 CanvasObject。Canvas receipt 提交后重放直接返回原结果；来源对象已删除时不会重建来源对象，可使用创建快照的位置生成独立结果对象。

TaskRun 非 succeeded：恢复失败并显示实际状态，不写成功状态。run failed / cancelled 时可由用户选择“保留资产并结束关联”，该命令验证原资产 receipt、TaskRun 终态和操作 Journal，在项目锁内完成 Canvas Journal，保留资产、版本、Task、Run 及其诊断；同幂等键可重放。

Web Lock 超时：拒绝写入，Journal 保留；重获锁后通过同一 operationId 恢复。跨 Asset/Task/Canvas 仍是分域事务，不宣称整体原子。
