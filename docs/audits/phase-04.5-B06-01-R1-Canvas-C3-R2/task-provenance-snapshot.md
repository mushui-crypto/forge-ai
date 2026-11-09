# Task 来源快照与资产追溯

新 Canvas Task 的现有 `creationContextSnapshot` 增加可选不可变字段：`canvasSource: { object: CanvasObject; capturedAt: IsoDate }`。snapshot 同时包含 Project ID，CanvasObject 自带 projectId / documentId / ID、正文、尺寸、位置、MaterialRef 和正式 AssetVersion references。相关资产版本仍通过既有 `snapshot.assets` 引用，不另建重复字段。

TaskRepository 在创建时验证快照对象与当前项目 Document 中对象完全一致；之后验证 snapshot ID、来源和字段保持不变。TaskRun 的 `contextSnapshot` 也包含相同来源快照。对象后续改动或删除不会修改 Task/Run 快照。既有历史任务没有该字段时继续读取为缺失，不追补或猜造。

MaterialStorage 清理检查包含 Task 创建快照里的 MaterialRef；即使 CanvasObject 删除，任务历史仍能保留素材引用。正式 AssetVersion 仍独立持有自己的 MaterialRef 与来源记录。
