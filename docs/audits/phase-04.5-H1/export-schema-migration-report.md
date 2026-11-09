# 同库增量 Schema 升级

数据库名称仍为 forge-p045-infrastructure。版本 v3→v4，仅新增 export_records（id keyPath、projectId 索引）和 export_files（id keyPath、projectId 索引、唯一 exportId 索引）。v1/v2 原有升级链保留。未知结构拒绝写入；不删除、重建旧 Store，不变更旧 ID。

真实 Chrome：node scripts/h1-export-browser.mjs，独立临时 Profile，PASS。由正式开发种子建立隔离数据，复制其完整旧 schema/记录至独立 v3 测试数据库，再通过正式 Runtime 升至 v4；15 个旧 Store 的记录 JSON 逐项一致，Blob 字节另外逐项计算 SHA-256 并对比，避免仅比较 Blob 的 JSON 空对象。创建正式 ExportRecord、重复提交同 ID、刷新后再次读取均通过。没有操作用户现有数据库。

自动化注入升级 Guard 失败，事务回滚后仍为 v3、无 export_records；重新取得锁后升级成功，原项目记录及 revision 保留。

旧基础设施测试原来固定断言最终 schema 3；本轮因正式升级改为当前目标 4，并增加两个 Export store 断言，原数据保留断言未删除或放宽。
