# I1 跨域恢复验证

全部故障标记 TEST_INJECTION，仅操作独立 Profile 数据。

| 故障 | 实际 Chrome 结果 |
|---|---|
| Review 决策域提交后中断 | 原 Journal 保留；刷新 Review 页自动恢复 approved，追加恰好一个版本、一个动作 |
| 重复 Review 恢复 | 原 operationId 重放两次，版本和动作数量不变 |
| IndexedDB Canvas 写入 AbortError | 原对象列表不变；原 key 重试得到唯一正式新对象 |
| 导出生成前中断 | failed 与原根持久化；刷新 Export 页恢复 ready |
| QuotaExceededError | ready 事务回滚，原根重试完成；不提交无效文件引用 |
| 素材损坏/缺失 | 正式 MaterialStorage/Export Service 拒绝文件，保留诊断 |
| Guard 失效 | 后续文件提交拒绝，原根保留；重获锁后恢复 |
| 双标签重复创建 | 同 key 返回同 Export ID |
| 双标签同 revision 竞争 | 一个成功，一个 REVISION_CONFLICT |
| 真正 Web Lock 被另一标签持有 | LockManager 超时返回 LOCK_TIMEOUT，写入 callback 不执行 |
| 来源删除 | 完成的 Canvas 源删除后保留历史；已导出 Asset 永久删除后文件与快照可读 |

跨 Repository 均采用根 Journal、收据和幂等向前恢复，不宣称跨事务原子。失败 Run 重试新建 Run/Execution 并保留失败历史；Workflow 不被后台自动推进。
