# MaterialStorage

`save` 接收 Blob，支持 PNG/JPEG/WebP/SVG/GIF/JSON/TXT 及其他二进制；保存字节、MIME、大小、创建时间、Mock 标记及 SHA-256。宽高、格式不可验证时为 null，不从目标规格推测。稳定 URI 为 `forge-material:///p/<项目ID UTF-8 base64url>/<素材UUID>`；不将 blob URL 或 Base64 素材写入 localStorage。get 对每次读取重新计算 SHA-256；缺失返回 MATERIAL_MISSING，摘要或元数据损坏返回 CORRUPT_DATA；exists 对缺失返回 false。相同 save key 对相同内容及类型重放原引用，参数不同返回冲突。

save 是 temporary：同一事务提交 ID 保留、Blob、Metadata 和保存 CommandReceipt。pin 是独立操作：可信 journalCheck 确认 operationId 后，校验摘要，在同事务提交 pinned 状态、MaterialPinReceipt 和对应命令收据；同操作/同 key/hash 重放，冲突拒绝。PinReceipt 字段严格遵循冻结契约，资产关联需要未来以 operationId 查权威日志，不虚构 assetId。

临时清理在项目锁内检查元数据、PinReceipt 索引及可信引用检查器；没有正式资产/画布/未完成操作引用的可信检查器时拒绝删除。已 pinned 或有 pin 收据禁止删除；不存在的素材可返回 deleted=false 并保存幂等收据。测试中的日志和引用检查器为模拟，不等同于正式 Repository 集成。

## 备份与重新导入设计入口

后续受控备份服务应以项目 scope 导出 MaterialRef、Metadata、Blob、SHA-256 和相关 operation/receipt 清单，在导出时重新核验摘要；导入时先验证项目归属、哈希、ID 和现有内容，再通过持锁、幂等命令安全导入，冲突进入人工恢复而不覆盖。当前尚无该服务、文件格式或 UI，不能声称已备份。浏览器配额、清除、逐出和跨浏览器/设备均可能丢失字节。
