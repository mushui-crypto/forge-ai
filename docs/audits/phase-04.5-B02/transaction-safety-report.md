# 事务与失败恢复

1. ID allocate：唯一索引及 ID 记录/分配收据同事务；mapLegacy 的 ID 与映射同事务。
2. Material save：预先计算摘要，然后持有项目锁及注册表锁；ID、Blob、Metadata、命令收据同一个 IndexedDB readwrite 事务。每个 add/put/delete 前及提交前重新检查 B01 Guard。失败时中止事务；真实 Chrome 在写命令收据时注入 QuotaExceededError，验证前面三个 store 均未增加。
3. pin：先由可信检查器核验同项目已持久化的操作日志及素材目标，再校验字节摘要；在单个事务中写 pinned 元数据、PinReceipt 和命令收据。AssetVersion 与 pin 不在同一事务，未来服务必须先 journal → pin → AssetVersion + AssetOperationReceipt → journal completed。中断时以 operationId 查 journal/PinReceipt/资产收据恢复；已 pin 的素材保留，不假称跨库原子。
4. deleteTemporary：外部引用检查在项目锁内，事务内再次核验状态和 pin 索引，再原子删除 Blob/Metadata 并保存清理收据。该检查器必须覆盖 AssetVersion、Canvas 和未完成操作，并保证所有参与写入者遵循相同项目锁；B02 默认不提供此证明，故拒绝清理。

事务回调仅可等待本事务内的 IDB 请求，不能等待网络、计时器或摘要。若错误的调用使 IDB 已自动提交，封装返回 RECOVERY_REQUIRED 并尽可能附带 operationId，而不宣称回滚；fake-indexeddb 测试已覆盖。配额及其它事务异常映射 STORAGE_UNAVAILABLE，旧数据不清空。锁失效后后续写请求被拒绝；B01 已说明浏览器无法同步终止正在运行的 JS，旧客户端也可能绕过锁。
