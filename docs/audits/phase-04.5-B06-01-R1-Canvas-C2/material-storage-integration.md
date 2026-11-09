# 素材存储接线

Canvas 使用 CanvasService 根命令导入 Blob，MaterialStorage 元数据记录 originalFileName、MIME、尺寸、大小、SHA-256、创建时间；无法确认尺寸时为 null。旧 metadata 缺少 originalFileName 时读取归一化为 null，测试确认未回写原记录。保存命令 hash 包含文件名，改变文件名复用同一 key 返回 IDEMPOTENCY_CONFLICT。图片使用正式 MaterialRef 和持久化 URI；UI 的 Object URL 用于展示，项目离开或引用移除时释放。

直接保存的格式由 MaterialStorage 保持通用；Canvas 上传通过文件内容识别 PNG、JPEG、WEBP、GIF、SVG。创建、替换不删除旧素材。
