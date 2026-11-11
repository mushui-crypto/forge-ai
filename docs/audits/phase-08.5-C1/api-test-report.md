# API 测试报告

## 接口与认证边界

| 接口 | 匿名 | 需要 CSRF | 说明 |
|---|---:|---:|---|
| `POST /api/v1/auth/register` | 是 | 严格 Origin/Referer | 生产默认注册关闭；成功 201 并创建 Session |
| `POST /api/v1/auth/login` | 是 | 严格 Origin/Referer | 失败统一为 401；超限 429 + Retry-After |
| `POST /api/v1/auth/logout` | 是（幂等清理） | 有有效 Session 时需要 | 撤销服务端 Session、清除 Cookie |
| `GET /api/v1/auth/me` | 否 | 否 | 401 或安全用户摘要、CSRF token、expiresAt |
| `GET /api/v1/auth/sessions` | 否 | 否 | 只列出当前用户 Session |
| `DELETE /api/v1/auth/sessions/:sessionId` | 否 | 是 | 只撤销当前用户 Session；他人 ID 404 |

全部响应使用 `{ data, error, meta }`；Cookie API 响应为 `no-store`。跨源 CORS 仅允许配置的精确 Origin 且允许 credentials；不使用 wildcard。

## 覆盖

- API 错误 envelope、JSON 验证、公开/受保护行为。
- 注册/登录/登出、密码与 token 不泄漏。
- CORS credentialed preflight 和 allowlist。
- CSRF header/cookie、Origin/Referer 检查。
- 用户 A/B Session 列表及撤销隔离。
- 服务端 Session 过期/撤销后 401。
- 未配置数据库时认证 API 返回脱敏 503，health/system info 路由仍保持可用（见 P08.5-A 回归）。

测试源：`scripts/p085-c1-identity.test.mjs`、`scripts/p085-c1-browser.mjs`、`scripts/p085-a-api.test.mjs`。最终命令结果记录在 [PostgreSQL 集成报告](postgres-integration-report.md) 和 [浏览器结果](browser-test-results.md)。
