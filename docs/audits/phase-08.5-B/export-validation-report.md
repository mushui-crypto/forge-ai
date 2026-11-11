# Export PostgreSQL Repository Validation

## 已修复

- Export 创建时校验 Asset、AssetVersion、Material 的 Project 作用域及 Asset→Version 关系。
- AssetVersion 必须与持久化版本快照一致，版本的 `material.id/uri` 必须匹配来源 Material。
- 有 Material metadata 时核对 project/material ID、URI、类型、原文件名、大小、SHA-256、actual metadata、mock 标记；无 metadata 时只接受明确指向该 AssetVersion 的同项目 MaterialReference。
- 导出来源快照在后续状态 revision 中不可变；资产修改不会覆盖历史 Export 快照。
- 资产软删除或永久删除后，已存 Export 及 revision history 仍可读取；创建新 Export 时拒绝已删除来源。

## PostgreSQL 测试

真实 PG 集成覆盖：合法来源、错误 AssetVersion、错配 Material、真实跨项目 Asset/Version/Material、head 与 revision history 回滚、状态 revision 冲突、归档后可读、软删除和永久删除后来源快照及 Export revisions 可读。

结果：`npm run test:postgres` 通过；全套 `npm test` 3 次均 184/184 通过。

## 尚未覆盖

- 文件 Blob 不存 PostgreSQL；对象存储和下载授权未实现，`ready` 只代表数据库中的元数据状态。
- 不支持资产永久删除后新建 Export；只保留删除前已生成的历史。
