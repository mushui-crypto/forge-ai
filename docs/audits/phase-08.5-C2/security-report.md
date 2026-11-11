# 安全报告

## 已实现

- 成员 API 从 C1 opaque Session Cookie 解析当前 User；不信任 body `userId`、`role` 或 `ownerId`。
- 写请求要求 C1 CSRF header、Session 内 token、可读 CSRF Cookie 三者一致，并验证可信 Origin。
- 项目成员、邀请列表和转让历史按 Project ID 与服务端 Principal 联合查询；无权限和跨 Project 请求不暴露成员记录，返回 404。
- 邀请 Token 用 CSPRNG 生成，DB 只存 SHA-256 摘要；邀请接受额外匹配登录邮箱。
- Postgres 外键、CHECK、活跃成员唯一、Owner 唯一和单 pending invite 唯一约束作为数据库最后防线。
- 邀请 Token 仅由创建/重发响应返回一次；业务日志只记录 URL route，不输出请求 body。

## 边界和残余风险

- C2 未实施 C3 全量业务 API 授权、资源 IDOR 检查或 Viewer 对生成 API 的拒绝拦截；不能据此开放云端业务资源。
- 没有密码重置、邮箱验证、MFA、第三方登录或正式邮件服务，继承 C1 已记录的风险和配置边界。
- 开发邀请 Token 是链接持有者凭证，应避免复制到公开渠道；本阶段没有邮件投递、链接泄漏扫描或邀请审计告警。
- 所有权历史保留使已有转让的 Project 暂不能硬删除；没有归档机制。
- 单元/集成测试无法替代生产部署代理、Cookie HTTPS 和正式 CORS 域名审查。
