# 浏览器测试结果

## Chrome C1 认证场景

使用隔离的临时 Chrome profile、测试 API 端口与 `DATABASE_URL_TEST`：

- Chrome 通过真实浏览器注册并自动保留 Cookie。
- `GET /auth/me` 从 HttpOnly Session 恢复同一用户。
- `document.cookie` 能看到 `forge_csrf`，看不到 `forge_session`。
- 缺少 `X-CSRF-Token` 的 logout 返回 403；提供匹配 token 后 logout 成功，下一次 `/auth/me` 返回 401。
- DevTools Cookie 检查 `forge_session.httpOnly === true`、`sameSite === Lax`；CSRF cookie 可读。
- 服务器日志中未发现测试明文密码或 CSRF token。

脚本：`scripts/p085-c1-browser.mjs`；命令：`npm run test:browser:p085-c1`。结果：通过。测试环境 Chrome 156.0.8078.80，Node v22.23.2，2026-11-10 UTC；使用临时隔离 profile 和专用测试数据库。

## Local Mode / IndexedDB

- C1 未改 React 页面、Local Service Graph、IndexedDB Repository、Mock Runtime 或现有本地 API Client；不会强制请求 auth API。
- 另运行 P08.5-A 的 Chrome 页面/API smoke，确认前端照常加载、通过 Vite Proxy 调用 health/error API，并由实际开发 Server 配置连接 `forge_ai_dev` 后让匿名 `/auth/me` 返回 401（而非未配置存储的 503）；初次运行期间遇到 Vite 页面热更新造成 CDP execution context destroyed，脚本加入有限重试后通过。
- Local Mode 数据核心回归以 P08.5-B Final Browser Regression 的 D1/Canvas Agent/Export 证据为基线；本轮未清理已有正式浏览器 profile 或 IndexedDB。
- C1 全新 Chrome profile 没有既有 Local 项目，因此不据此声称重新验证了既有 IndexedDB 内容、浏览器重启恢复或 P08 的完整页面流程。

本轮没有清理既有 Chrome profile 或 IndexedDB；当前 C1 浏览器用例不操作 Local Mode 数据。P08.5-B Final Browser Regression 已验证 D1 Asset Lifecycle、Canvas Agent 与 Export；本轮未重复操作这些资产/项目，以免触碰既有数据。
