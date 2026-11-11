# P08.5 Server Security Boundary

## 信任边界

```text
Browser / React (untrusted)
  → HTTPS API boundary (CORS is not authentication)
    → Authentication middleware (Session → Principal)
      → Project Permission (Principal + project + action)
        → Application Service / domain validation
          → Project-scoped Repository / PostgreSQL constraints
            → DB credentials remain server-only
```

TokenBox keys、DATABASE_URL、Session signing/verifier secrets 与邮件凭据只存在服务端 Secret Store/environment。浏览器只持有受保护 Session Cookie；不得含数据库凭据，Session token 不写 localStorage/sessionStorage。

## 当前状态

**已有：** P08.5-A 的受限 CORS、请求大小上限、统一响应、API 日志；环境配置区分 server-only TokenBox 凭据。Auth middleware 目前只有占位类型，未执行认证。 \
**未实现：** Session、账号、Project Owner/Member/Role、CSRF、IDOR 防护、业务 API 授权。当前 API 仅 health/system info，无权据此访问私有数据。

## 必须实施的控制

- 服务端独立校验每个请求，不能信任前端 `userId`、`projectId`、role 或按钮状态。
- 资源必须在授权 Project Scope 下查询/写入；子资源 ID 同样校验 Project 归属。
- 默认拒绝，权限只授予明示 action；匿名只可访问明确公开 API。
- Cookie Session 请求需 CSRF 防护和严格 Origin 校验；CORS 只控制浏览器跨源读取，不是访问控制。
- 登录、注册、密码重置、邀请接受限速；错误对外脱敏，内部日志使用 request/correlation id，不记录秘密值。
- Session/密码重置/邀请 token 有服务端期限和撤销；登出必须使服务器端凭证失效。
- PG 账号采用最小数据库权限；业务 API 不向前端暴露 SQL 错误、表结构、堆栈或凭据。
- 对所有 Project 资源 IDOR 测试覆盖：用户 A 尝试直接 GET/PATCH/DELETE 用户 B Project 的每种资源和嵌套子资源。

参考：OWASP [Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet)、[Authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)、[IDOR Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html)、[CSRF Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)。

## 最低安全验收用例

1. 未登录用户不能读任何私有 Project/资源。
2. 已登录用户不能凭猜测或替换 URL/body Project ID 访问无成员关系 Project。
3. 成员不能跨角色执行 owner action；owner 操作需审计。
4. 子资源 projectId 不匹配时拒绝且无写入副作用。
5. Session 过期/撤销、密码重置、账号 suspension 后旧 Cookie 立即失效。
6. CSRF 缺失/恶意 Origin 的状态变更被拒绝。
7. Cookie、密码、Session token、TokenBox Key、数据库 URL 不进入 API 响应/日志。
8. Local Mode 仍可使用，但无法以同一 ID 绕过 Server API 授权。
