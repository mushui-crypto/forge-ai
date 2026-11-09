# Canvas 正式服务边界

CanvasWorkspace → useCanvasController → Facade → Canvas / Agent / Asset Service → Repository。ProjectProvider 提供正式 projectId；CanvasService 分配正式 Document/Object ID，MaterialStorage 通过导入根 Journal 保存 Blob、Metadata 和 MaterialRef，读取验证 SHA。AssetService 提交正式版本，Asset.source 保存 Canvas Document/Object 来源。Agent 通过正式 Task/Run 与资产输出，画布结果通过 CanvasService 创建并保存 TaskRun 来源和 AssetVersion 引用。

Undo/Redo 保留内存历史，最终状态经 CanvasService 排队保存；保存中不可重复撤销重做。队列阻止失败后继续覆盖，保留未保存内容；对象正式来源与未知 JSON 字段得以保留。CanvasService.apply 对被 Task/Asset 引用的对象拒绝删除；全量 upsert 维持图层顺序。对象预览 Blob URL 在引用消失、项目切换或卸载时释放，不进入正式内容。

限制：保存正式资产当前没有把新 AssetVersion 同步写入原 CanvasObject.references；资产来源可从 Asset.source 追溯，反向引用及失败恢复需后续补齐。
