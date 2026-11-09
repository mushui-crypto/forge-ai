# Asset 来源追溯（R4）

AssetWorkspace 的版本详情从不可变 AssetVersion.source 展示 Project、来源类型、CanvasDocument、CanvasObject、Task、TaskRun 与 WorkflowExecution ID。存在 Task 来源时，页面通过 TaskService 读取 creationContextSnapshot.canvasSource 并展示完整只读快照；通过 CanvasService 查询来源对象是否仍存在，明确标记“当前对象存在”或“来源对象已删除”。

删除来源 CanvasObject 不会重建对象。Task / TaskRun 快照保留历史 ID 与捕获时对象内容。Asset / AssetVersion 删除后，历史记录不依赖反向查询已删除的 Asset 实体。

自动化测试证明 Canvas 历史来源可在删除 Asset 后保留并修改独立字段，Task / TaskRun 快照不变，终态 Review 保留原目标 Asset ID。真实 Chrome 来源删除后展示快照场景仍未完成专项验收。
