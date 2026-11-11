# PostgreSQL 集成报告

新增迁移 `007_security_audit_events.sql` 与 `008_security_audit_no_truncate.sql`，未变更 001–006。迁移由现有 advisory lock/checksum runner 管理，审计事件不可更新/删除/清空。测试使用 `DATABASE_URL_TEST` 指向隔离 PostgreSQL；测试跳过或环境缺失不得算通过。

`scripts/p085-c3-authorization.test.mjs` 验证角色策略、无成员 Project 拒绝、Project/父资源复合 scope 查询及审计 append-only 约束（UPDATE/DELETE/TRUNCATE）。`npm run test:postgres` 实际通过 6/6；其中 C3 新增集成用例 2/2。隔离测试 PostgreSQL 的 007–008 migration 成功执行。

业务 API IDOR/撤权并发、事务写入回滚的 PG 覆盖依赖这些 Server API 出现后再验收。
