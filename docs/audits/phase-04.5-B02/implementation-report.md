# P04.5-B02 实施报告

日期：2026-11-08。依据冻结的 08–12 契约和 B01 报告；未更改它们或旧业务页面、模型、localStorage 路径。新数据层尚未被旧 UI 使用，不能声称跨阶段业务已经打通。

## 已实现

- `src/infrastructure/database/database.ts`：同源 IndexedDB 管理器、版本 2 schema、明确初始化、只读打开、连接关闭、已知 v1→v2 升级、阻塞及异常处理、事务和写入 Guard。
- `src/infrastructure/database/storage-capacity.ts`：能力检测、estimate 和显式 persist 请求，保留浏览器拒绝结果。
- `src/infrastructure/identity/persistent-id-generator.ts`：完整 IdGenerator，持久化 ID 唯一索引、幂等分配、查询、历史映射与冲突；复用 B01 candidate 和锁上下文。全局项目历史映射需传入同一 B01 lockManager，以获得全局目录→项目→注册表锁。
- `src/infrastructure/material/material-storage.ts`：冻结签名的 save/get/exists/getMetadata/pin/getPinReceipt/deleteTemporary，持久 Blob、元数据、摘要和收据。临时保存与 pin 按冻结契约为独立操作；PinReceipt 通过 operationId 关联将来的权威操作，不凭空增加资产字段。
- `scripts/infrastructure-b02.test.mjs`：fake-indexeddb 自动化；`scripts/infrastructure-b02-browser.mjs`：独立 Chrome 和真实 IndexedDB / Web Locks。新增开发依赖 fake-indexeddb，未用它充当真实浏览器。

## 集成边界

真实浏览器中测试数据库确实被创建、写入和刷新读取；尚未在应用数据源中启用。pin 需要注入可信的持久化 journalCheck；缺少验证器或验证失败返回 RECOVERY_REQUIRED，默认不固定。deleteTemporary 需要可信引用检查器证明资产、画布和未完成操作无引用；缺少时保留素材并返回 RECOVERY_REQUIRED。B02 测试使用模拟检查器验证原子行为，正式日志及跨域引用查询属于后续 Repository / Service 集成。

数据库 `initialize(context)` 是显式初始化入口；普通 `open(context)` 和 `openReadOnly()` 不在数据库不存在时静默新建。真实数据被清除后必须先检查备份再由上层显式决定初始化；本层不能凭空恢复被删除的字节。
