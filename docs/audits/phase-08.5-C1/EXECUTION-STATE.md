# P08.5-C1 执行状态

日期：2026-11-10 \
基线：`main` / `2d5a337`；P08.5-A/B 和本轮 C1 均在同一未提交工作区。开始时已有大量 P08.5-A/B、浏览器证据和业务文档未提交修改，本轮未重置、覆盖或提交。

## 结论

| 能力 | 状态 | 分类 |
|---|---|---|
| Email 注册与唯一约束 | 已实现；生产默认关闭注册 | 新增能力 |
| Argon2id 密码哈希 | 已实现，含固定 dummy hash 的无账号登录路径 | 新增能力 |
| opaque Session | 已实现；32-byte CSPRNG token，数据库只存 SHA-256 verifier | 新增能力 |
| 过期与撤销 | 已实现；默认 30 分钟 idle、7 天 absolute，登出/按当前用户撤销 | 新增能力 |
| CSRF/CORS | 已实现；同步 token、Origin/Referer allowlist、credentialed exact-origin CORS | 新增能力 |
| 登录限速 | 已实现；PostgreSQL 共享计数及 advisory lock 序列化并发失败 | 新增能力 |
| Current user / Sessions API | 已实现；身份来自服务端 Session | 新增能力 |
| Project Membership / Permission | 未实现 | 后续 C2/C3 |
| 前端登录界面、Server Mode 切换 | 未实现；Local Service Graph 未改 | 后续 C4 |
| 邮箱验证、密码重置、MFA、第三方登录 | 未实现 | 产品/后续阶段 |

## 变更范围

- 新增 `server/src/modules/identity/`、可复用的 `AuthContext` resolver、API handlers 和 `004_identity_sessions.sql`。
- 新增 `argon2` 运行时依赖，`.env.example` 增加认证配置。
- 新增 PostgreSQL API 集成测试和 Chrome 浏览器测试。
- 新增 migration 004 已通过迁移器应用于本地 `forge_ai_dev` 和专用测试库；核对 001–003 checksum 未变。迁移只新增身份表/索引，没有删除或覆盖业务数据；未连接生产数据库。测试 PostgreSQL 容器已停止，测试卷保留。
- 未修改 Local Service Graph、IndexedDB、D1–I1 契约和前端业务页面；未启动 C2/C3/C4/D/E/P09；未提交/推送/合并。

## API 清单

- `POST /api/v1/auth/register`（注册开关关闭时返回 403）
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/logout`
- `GET /api/v1/auth/me`
- `GET /api/v1/auth/sessions`
- `DELETE /api/v1/auth/sessions/:sessionId`

全部使用统一 `{ data, error, meta }` envelope 和 `Cache-Control: no-store`。

## 验收摘要

最终验收已完成：`npm test` **185/185 通过，连续 3 次**；`npm run typecheck`、`npm run lint`、`npm run build` 通过；`npm run test:postgres` 通过；Chrome C1 Cookie/CSRF 测试和 P08.5-A 前端/API smoke 通过；`git diff --check` 通过。测试环境为 Node v22.23.2、npm 10.9.8、Chrome 156.0.8078.80，时间 2026-11-10 UTC。完整结果见 [PostgreSQL 集成报告](postgres-integration-report.md)、[浏览器结果](browser-test-results.md) 和 [未决问题](unresolved-issues.md)。

**阶段状态：** 实施完成，待产品负责人验收。此状态不表示生产部署获准。
