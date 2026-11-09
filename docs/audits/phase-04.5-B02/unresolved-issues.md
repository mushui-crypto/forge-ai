# 遗留与后续边界

1. B02 不接 Asset / Canvas / Task / Workflow Repository。pin 需要可信 journalCheck，deleteTemporary 需要可信引用检查器；两者默认拒绝，测试中的检查器是模拟。正式 OperationJournalRepository、ReviewOperation、Asset/Canvas 引用校验和恢复协调器须由 B03 及后续阶段实现并接入，当前不能证明正式资产的端到端 pin/恢复或安全清理已完成。
2. 本阶段未启用新数据源，现有 UI 和旧存储继续绕过新 IndexedDB / Guard；不能将当前应用描述为已经只读降级或全局单写者。切换前需按冻结契约处理旧客户端与备份。
3. 断开连接、浏览器清除或逐出会导致丢失；普通 open 对缺库报错而不自动重建，但仅凭被清除的同一数据库无法区分首次使用与曾被清除。`initialize` 必须由上层在检查备份后显式调用；当前备份/重新导入仅有设计入口，没有实现。
4. Operation Journal store 目前只建 schema，未实现写入、重放、权限及完成状态。保存和 pin 各自的 IDB 原子性已测试，跨 AssetRepository 提交并非原子。旧数据迁移、跨设备一致性、浏览器实际逐出/真磁盘满和其它浏览器尚未验收。
5. npm 安装测试依赖后 `npm audit` 报 10 项 moderate，涉及现有 ESLint / TypeScript ESLint / minimatch 依赖链；fake-indexeddb 未出现在报告中。本阶段未自动升级或修改旧依赖。
6. 生产 Service 必须传递正确的锁上下文、operationId、可信 journalCheck 和引用检查器；事务回调不得进行非 IDB 异步等待。锁被强制抢占时，异步 JS 无法被浏览器强行停止，不能让绕过 Guard 的旧写入参与新权威路径。

B02 基础设施和本报告在此结束；没有启动 B03。
