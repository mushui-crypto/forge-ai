# 根操作与恢复

CanvasService 为根操作、素材、对象和阶段分配稳定 ID。OperationJournalRepository.prepareWithMaterialStage 在同一 IndexedDB 事务提交 prepared Journal、Blob、Metadata 和阶段收据。CanvasRepository 在第二个事务提交对象和根收据，再推动 Journal 至 domain_committed / completed。两个事务之间不声称原子。

OperationRecoveryService 调用 CanvasService.recoverMaterialImport，校验作用域、收据、hash 和 Blob 后重放。自动化测试覆盖暂存后中断、画布提交后中断、重复恢复、暂存缺失后保留 Journal。Chrome 使用独立数据库通过故障注入制造暂存后中断，刷新后通过正式恢复服务恢复并重复执行；不是通过页面点击注入故障。素材清理仍由正式引用检查器保护未完成 Journal 与画布引用。
