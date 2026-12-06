-- 058_admin_providers 手工补偿回滚脚本
--
-- 使用限制：
--   1. 仅用于上线前验证环境或确认无业务数据的场景。
--   2. 表中已有业务数据时禁止直接执行；必须先完成备份并确认备份可恢复。
--   3. 本脚本不进自动迁移链，只能由运维手动执行（psql 单事务执行）。
--   4. 仅删除 058 迁移新增的对象（provider / model_route / admin_audit_log 及
--      append-only 触发器函数），不触碰任何既有表。
--   5. 执行后须手工删除 schema_migrations 中 '058_admin_providers.sql' 的 ledger
--      记录（见文件末尾被注释的语句），否则重跑迁移会因 ledger 存在而跳过。

BEGIN;

DROP TRIGGER IF EXISTS admin_audit_log_no_truncate ON admin_audit_log;
DROP TRIGGER IF EXISTS admin_audit_log_immutable ON admin_audit_log;
DROP FUNCTION IF EXISTS reject_admin_audit_mutation();

DROP TABLE IF EXISTS admin_audit_log;
DROP TABLE IF EXISTS model_route;
DROP TABLE IF EXISTS provider;

-- 仅在确认需要重新应用 058 时，手工取消注释并执行：
-- DELETE FROM schema_migrations WHERE version = '058_admin_providers.sql';

COMMIT;
