# 安全报告

## 已实现

- 密码仅以 Argon2id 哈希存储；用户/API/log 中不写明文密码。
- Session ID 为高熵随机值，服务端只存 SHA-256 verifier；Cookie 为 HttpOnly，生产强制 Secure，显式 SameSite=Lax。
- 同步 CSRF token、双重提交 header/cookie 比对及严格 Origin/Referer allowlist；CSRF 防护作为 SameSite 的补充。[OWASP CSRF Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html) · [OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet)
- 登录失败以 email digest 和来源 IP digest 做 PostgreSQL 计数；事务 advisory lock 序列化并发尝试，阈值/窗口可由环境配置。只记录失败类别和 request ID，不记 email、IP、密码、Cookie、token 或数据库错误文本。
- Session revoke 以 `(session_id, authenticated_user_id)` 更新；没有客户端 `userId` 覆盖能力。
- API 有 exact-origin credentialed CORS、JSON body 上限、no-store、安全响应头和统一脱敏错误。
- 生产注册默认关闭，避免在产品尚未决定开放/邀请制及邮箱验证前自行对外开放。

## 已测试

- 注册、唯一性、Argon2id 存储、不泄漏凭据、通用登录错误。
- Session 多设备、过期、撤销、登出、跨用户撤销拒绝。
- 缺失 CSRF、恶意 Origin、错误密码限速、并发失败限速。
- Chrome 读取 `document.cookie` 无法取得 HttpOnly Session；安全变更缺 CSRF 令牌被拒绝。
- 生产 Cookie 的 Secure/HttpOnly/SameSite/Path 标志。

## 仍存风险 / 未覆盖

- Email 唯一冲突 API 返回 409，仍可被用于探测已注册地址。用户要求登录错误避免枚举已实现；开放注册上线前仍建议产品决定邮箱验证/邀请流程，并统一注册公开响应策略。
- 目前限速使用连接的 `remoteAddress`，没有信任任意 `X-Forwarded-For`。部署在反向代理后需以明确的可信代理配置保留客户端 IP，否则多个客户可能共享代理 IP 限额；不可直接信任未验证的转发头。
- 无邮件验证、密码重置、MFA、风险登录挑战、设备通知和审计保留策略。
- 本轮没有独立渗透测试或第三方安全审计。
- CSRF token 为 session-scoped 同步 token，存于 Session row；数据库权限必须最小化并限制访问。

OWASP 指引：[Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)、[Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)、[Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet)、[CSRF Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)。
