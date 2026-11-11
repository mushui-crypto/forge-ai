# Authorization 架构

新增 `server/src/modules/authorization/policy.ts`：

1. Session 身份必须来自现有 C1 `IdentityService.authenticate` / `AuthContext`。
2. `authorizeProject` 通过活动 Membership 查询服务端角色；缺少成员关系或未授权操作统一使用 404，隐藏私有项目是否存在。
3. `authorizeScopedResource` 仅接受固定资源表 allow-list，查询同时限定 `project_id`、资源 `id` 和可选父资源 ID。调用者不得以客户端 role/userId 作为授权事实。
4. API Controller 应在业务操作前依次调用身份、Project、Action、资源 Scope 检查；当前仅 C2 路由存在，不把该 helper 宣称为已接入所有领域。

`SecurityAuditService` 写入 migration 007 的 `security_audit_events`。事件只存 actor/project/action/resource/result/requestId 和数据库时间，不提供原始请求正文字段。迁移 007/008 的数据库触发器拒绝 UPDATE/DELETE/TRUNCATE。

竞态边界：Project/Membership 查询是请求时刻的快照。未来关键写 API 必须把授权 Membership 行锁定与业务写入放入同一个 PostgreSQL 事务，或以受约束 SQL/事务隔离保证撤权先后顺序。当前未暴露的业务写 API 没有被虚构实现。C2 所有权转让仍沿用其既有原子事务。
