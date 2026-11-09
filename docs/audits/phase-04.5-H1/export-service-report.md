# ExportService / Facade

src/services/export/export-service.ts 已注册到既有 Service Graph，Facade 的 exports 暴露正式能力。create/list/get/generate/getFile/recoverOperation 使用 AsyncResult，创建和生成使用 Commit。写入复用项目 Web Lock、Guard、IdGenerator、Operation Journal 和 Repository 收据；UI 不构造收据。

创建时去重并稳定排序来源、捕获指定 AssetVersion / 素材元信息 / 审核 / canvasSource 快照。生成使用稳定文件 ID 和根操作，失败保留诊断，已提交文件按权威收据完成日志。OperationRecoveryService 接入 Export create/generate。

H1-02 数据层及 H1-03 原文件/ZIP STORE writer 已完成；Export UI 已正式接入并通过完整验收。
