# 邀请流程报告

## 生命周期

1. Owner/Admin 提交邮箱和 Admin、Editor 或 Viewer 角色。Admin 只可发 Editor/Viewer。
2. 服务端规范化邮箱，生成 32-byte CSPRNG Base64URL Token；PostgreSQL 只存 SHA-256 Token 摘要。
3. 默认有效期 7 天。接口返回 Token 一次，开发 UI 提供可复制邀请链接；没有正式邮件服务。
4. 收件人先注册/登录，再提交 Token 接受或拒绝。接受时校验 Session 用户的数据库邮箱与邀请邮箱规范化后相同，并在事务中写 Membership、更新 Invitation 状态。
5. 管理者可撤销 pending 邀请或重发。重发轮换 Token 摘要并刷新有效期，旧 Token 即失效。

## 状态与冲突

- 重复 pending 邀请由 Project+邮箱 partial unique index 拒绝；过期记录不会永久占用唯一槽位。
- 已有有效 Membership 时拒绝重复加入；已接受 Token 不可再次接受。
- 到期接受请求将邀请状态持久更新为 expired 后返回 410。
- 邀请拒绝记录 `declined`，不创建 Membership。
- 外部响应不接受客户端提供的被邀请用户 ID 或加入角色；邀请中的 Project、邮箱和角色是服务端数据库事实。

## 限制

开发邀请链接包含 Token，仅用于开发流程；任何可访问链接的人都不能直接加入，仍需登录且邮箱匹配。链接应按机密邀请处理。邮件发送、投递回执、邀请接受 UI 的跨设备恢复策略和正式邮件域名均未建设。
