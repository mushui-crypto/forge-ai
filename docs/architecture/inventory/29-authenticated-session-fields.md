# 登录会话读取的字段归属

基线 `13d1d2b`；承接 inventory/27 的非缓存 API 字段调查。P08.5 最初实现 `f58e61f` 即包含两份 user id 和行对象 id 覆盖。从 migration 004 起，identity_sessions.user_id 引用 identity_users.id，token_hash 是唯一的 char(64)；createSession 写入 64 位十六进制 SHA-256。旧行与新行走相同的内连接和精确哈希查找。本批没有改表、写入格式或 API。

**实际需求。** register、login 和 authenticate 都将用户行交给 toPublicUser；注册的 lastLoginAt 可以为空，登录后来自 UPDATE RETURNING。router 的 /auth/me 公开用户、csrfToken、expiresAt，并刷新 CSRF cookie。listSessions、revoke、logout 和闲置续期必须使用会话主键；business-router 的写事务把 session id、user id 和 tokenHash 交给 lockActiveSession。绝对/闲置过期、撤销和冻结用户继续由数据库在查找时排除。

**裁决。** 方案一保留旧 SQL，再为身份验证写一份适配器，仍有十二个列及两种 id 重命名。方案二让用户行与注册、登录共享同一行类型，以 session_id 显式区分会话。采用方案二，只返回九列：不回读已作为查询条件的 token_hash、只用于过滤的 revoked_at、已通过连接保证相等的 user_id。去掉为覆盖 id 而复制的行对象。无需第二次查询或调用方补字段。反向删除公开映射则会向 HTTP 暴露内部列名，且失去日期格式化与字段白名单；保留 toPublicUser。列表的 revoked_at 是公开 revokedAt 的来源，不能因 authenticate 不读它而一起删除。事务内授权校验不能被请求入口的查找替代，未更改锁和过滤条件。

**回归。** 在自有 PG 16.14（127.0.0.1:54347，46 条迁移，最后 051）执行原生产实现加新断言的 C1：1 通过。断言比较注册、二次登录与各自 /auth/me 的完整 data；另将当前会话的 idle 截止时间缩短，验证访问确实续期该行。把公开 user.id 改为 session_id 的变异使 C1 失败。恢复正确实现后：

    DATABASE_URL_TEST=<本批实例> node --experimental-strip-types --test --test-concurrency=1 scripts/p085-c1-identity.test.mjs scripts/p085-c2-membership.test.mjs scripts/p085-c3-authorization.test.mjs scripts/p085-c4-business.test.mjs

6 通过、0 失败、0 跳过；npm ci --offline --ignore-scripts 按原锁安装，typecheck、lint（328 个脚本语法检查）、build 通过。此处验证正常/失效会话、列表、HTTP 与业务权限，没有模拟所有并发锁顺序，也未验证生产存量数据库。停在可独立复审的提交；后续非缓存候选为 workflow-runtime 的事务校验，api 与 persistence 都检查用户状态并锁两表，而 identity.lockActiveSession 只锁会话，不能机械替换。日志关联、其他 DTO 和 UI 仍未全面调查。缓存调查由单独批次维护。
