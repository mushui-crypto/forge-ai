# PostgreSQL 集成报告

## Schema

新增 additive migration `004_identity_sessions.sql`，包含用户、Session 与登录限速表及索引。所有主键使用应用生成 UUID text，Email 规范化字段具唯一约束；Session 绑定 User 外键；账号状态有 CHECK 约束。未修改 001–003，也未执行数据重置。

## 测试数据库边界

测试使用 `.env.postgres` 中 `DATABASE_URL_TEST` 以及独立 `postgres-test` Compose 服务；迁移器运行两次以验证可重入。结束后测试服务停止、测试卷保留。新增 migration 004 也已通过 `npm run db:migrate` 应用于本地 `forge_ai_dev`，运行后核实 schema migration 记录及三个 `identity_*` 表存在。未连接生产库。测试只使用随机后缀账号；没有清理或重置既有业务表和 IndexedDB。

## 一致性

- 注册用户与首个 Session 用同一 PostgreSQL 事务写入。
- 注册并发唯一性依赖数据库约束，不依赖前置查询。
- 登录限速查询、Argon2id 校验、失败记录/Session 创建在事务中；email/IP advisory lock 防止并发失败绕过上限。
- 每个认证请求以 Session verifier、撤销状态、idle/absolute expiry 和账号状态重新查询 PostgreSQL。
- 登出与 Session revoke 是单条服务端更新，不存在浏览器本地状态作为失效事实。

## 集成覆盖

正向：注册、登录、多设备 Session、当前用户、列表和登出。 \
负向：重复 email、输入无效、错密码/未知用户统一消息、未认证、过期/撤销、跨用户 revoke、恶意 Origin、缺少 CSRF。 \
并发：十个并发错误登录仅前五个进入 Argon2 校验，后续五个获得 429。 \
持久化：数据库密码列为 `$argon2id$...`，session token 不以明文存储。

最终结果：`npm run test:postgres` **3/3 测试通过**（含既有 P08.5-B PG suite 与 C1 真实 PG/API suite）。`npm test` **185/185 连续 3 次通过**。环境 Node v22.23.2 / npm 10.9.8；时间 2026-11-10 UTC。
