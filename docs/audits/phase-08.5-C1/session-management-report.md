# Session 管理报告

## 当前已有能力

P08.5-A 仅有认证占位类型；此前没有用户 Session、服务端身份解析或认证 API。

## 新增能力

- Session token 使用 Node CSPRNG 生成 32 bytes 随机值，以 Base64URL 形式发到 Cookie；PostgreSQL 只持久化 SHA-256 verifier。
- 默认绝对有效期 7 天、idle 有效期 30 分钟；每次验证更新 `last_seen_at` 并延长 idle 截止时间，但不超过 absolute expiry。
- `GET /auth/sessions` 返回当前用户最近 50 个 Session 摘要，包含 `isCurrent`、创建/最近使用/到期/撤销时间，不返回 token、IP 或原始 User-Agent。
- `DELETE /auth/sessions/:sessionId` 使用已验证的 Session user ID 约束更新；跨用户目标表现为 404，撤销当前 Session 同时清除 Cookie。
- 登出撤销服务端 Session 并清除两枚 Cookie；无有效 Session 时仍安全幂等清除。
- Session Cookie：生产 `__Host-forge_session; Secure; HttpOnly; SameSite=Lax; Path=/`；开发 `forge_session`，不设置 Secure 以便本地 HTTP。
- `forge_csrf` 是不可用于身份认证的可读 token Cookie；安全变更请求必须同时提供匹配的 `X-CSRF-Token` header，并与当前 Session 中的 token 常量时间比较。

## 恢复行为

浏览器重开后，若 Cookie 仍有效，服务端 PostgreSQL Session 继续识别用户；Session 到期或撤销后受保护认证端点返回 401。C1 不会把身份 token 放入 localStorage，也不改变 IndexedDB 中的 Local Mode。

## 边界

Session 表按用户外键级联删除；当前不含后台清理 worker。Session 列表最多返回 50 条；过期/撤销历史行会保留。密码变更/找回尚未实现，因此本阶段没有密码变更后的 Session 全部撤销流程。
