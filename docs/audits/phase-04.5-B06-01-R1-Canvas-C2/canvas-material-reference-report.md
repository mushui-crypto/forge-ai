# Canvas 素材关系

Project → CanvasDocument → CanvasObject.content.material → MaterialRef → Blob/Metadata。CanvasRepository 保存前检查项目、URI、素材存在和 SHA；一个素材可被多个对象引用。复制对象复用引用；删除或替换对象不会删除素材。Canvas UI 通过 AssetService 读取素材以验证摘要，成功后创建临时预览 URL。图片不可用时保留对象并提示缺失或校验失败。

Chrome 测试验证上传、刷新、共享引用、替换、删除、Ashfall 画布隔离。现有正式素材列表只列出当前项目的正式资产当前版本中可读取的图片；Canvas 独立素材可通过复制对象复用，尚无独立素材浏览器。
