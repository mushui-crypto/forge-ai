# C3-R2 必要契约扩展提案

现状：冻结 `ExecutionContextSnapshot` 不含 CanvasObject 结构化内容，`Task.source` 只有 ID；当前界面在 intent 中拼接一部分对象信息，但不是可信且完整的独立快照。冻结契约要求保留创建上下文快照及跨域验证，没有规定将来源对象永久保留。

最小建议：在现有 Task 创建上下文快照增加可选的不可变 `canvasSource`（完整正式 CanvasObject 与捕获时间），不创建第二个实体或存储；新画布任务由 TaskService 在项目锁中捕获，Repository 验证项目、对象和快照不变，Material 引用检查纳入快照。既有无该字段的正式记录保持原样且标注缺失，不根据当前对象伪造历史内容。历史 Task / Asset 的来源 ID 保留，后续操作区分原有历史来源与新建活动引用。冻结文件本轮不静默改写，此文记录需要用户审阅的契约扩展。
