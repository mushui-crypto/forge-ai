# C2-R1 故障注入

- 自动化：损坏暂存 Blob 后 SHA 校验拒绝画布关联并保留 Journal；恢复测试数据后原 ID 可重试。
- 自动化：在单事务中的 Journal 已写、Blob 已写、Metadata 已写三个边界触发 QuotaExceededError；事务全部回滚，无引用及 pending Journal；重新打开服务并以同 key 重试和重放只创建一条记录。
- 自动化：素材暂存后的中断和 Canvas 提交后中断均可按 Journal 幂等恢复；Canvas 提交前 Guard 切为只读时写入被拒绝，Journal 保留，恢复锁后可以提交。
- 自动化：pending Journal 引用阻止临时素材清理；无可信引用检查器时拒绝；已完成且画布引用删除后，可信检查器允许清理。
- 独立 Chrome：实际 IndexedDB 的 `materials.add` 注入 QuotaExceededError，确认 Journal 与对象未提交；恢复过程中将 Guard 设置为不可写，确认写入拒绝、Journal 保留，恢复后重试成功。另在页面刷新前损坏 Blob 验证失败提示与修复重试。

以上测试是故障注入。浏览器的存储配额和 Web Locks 由测试替身触发，不表示真实磁盘耗尽或浏览器主动抢占锁。单事务内部失败会整体回滚；只有事务提交后才存在可前向恢复的 Journal。
