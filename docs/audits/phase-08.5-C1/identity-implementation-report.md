# Identity 实施报告

## 当前已有能力

- P08.5-A HTTP Server、API envelope、CORS、请求体上限、请求 ID 和安全响应头。
- P08.5-B PostgreSQL pool 与 additive migration runner。
- Local Mode 的 IndexedDB 和 Mock Runtime 独立存在。

## 新增能力

- `identity_users` 存储规范化唯一 Email、Argon2id `password_hash`、display name、账号状态与时间戳。Email 使用 NFKC 后规范化比较；API 不返回 password hash。
- 用户创建与首个 Session 在同一 PostgreSQL 事务提交；唯一约束处理并发重复注册。
- 登录将 unknown email、错误密码和非 active 状态统一为 `LOGIN_REJECTED` / 相同 401 消息，并使用 dummy Argon2id hash 降低账号枚举的时间差。
- `AuthContext` 只由服务端验证后的 Session 派生。接口不接受 `userId` 作为身份事实。
- 生产 `AUTH_REGISTRATION_ENABLED` 默认 `false`；开发/测试默认启用，部署者可显式配置。

密码参数采用 Argon2id：19,456 KiB、2 iterations、parallelism 1，达到 OWASP Password Storage 当前推荐的最低 Argon2id 配置。[OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

## 新增数据库结构

- `identity_users`
- `identity_sessions`
- `identity_login_limits`

新增 migration `004_identity_sessions.sql`，已应用于本地开发库和隔离测试库；不修改已应用的 001–003。迁移器依旧计算 checksum 并拒绝篡改已应用 migration。没有连接生产数据库。

## 未实现

邮箱所有权验证、密码重置、更换密码、MFA、OAuth/第三方登录、注册 UI、Project Membership/Permission、云端业务 API 授权。生产开通注册前需确认注册策略和邮箱验证方案。
