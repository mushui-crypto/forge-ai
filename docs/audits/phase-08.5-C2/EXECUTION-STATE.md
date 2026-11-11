# P08.5-C2 执行状态

日期：2026-11-10（Asia/Shanghai） \
状态：实现已落入当前工作区，待产品负责人验收。未提交、未推送、未合并。

## 范围与环境

- 基线包含工作区内 P08.5-A/B/C1 未提交实现；开始时已有多处代码、文档、截图和测试改动。本阶段未重置、覆盖或提交这些内容。
- 检查确认 C1 提供真实 PostgreSQL Session、User ID、邮箱及 CSRF 校验；原项目 PG Repository 在 `projects` 表，但尚无 Server 项目成员关系。
- 新增 Migration 005/006，分别建立 Membership/Invitation/ownership history 与保护所有权历史的项目删除约束。005/006 已应用于本地开发库与隔离测试库；没有修改 001–004 文件，没有清空或重置数据库，没有连接生产数据库。
- 全量 `npm test`：186/186 通过。`npm run test:postgres`：4/4 子测试通过（含 P08.5-B、C1 和 C2；C2 隔离 PostgreSQL/API 流程通过）。`npm run test:browser:p085-c2` 通过。typecheck、lint、build、`git diff --check` 通过。
- 测试 PostgreSQL 容器已停止，测试卷保留；开发 PostgreSQL 容器继续运行。没有提交、推送或合并。
- 集成测试和 Chrome 测试使用隔离 `DATABASE_URL_TEST` 与随机测试邮箱。Local IndexedDB、Mock Runtime 与 D1–I1 业务契约未改。

## 能力状态

| 能力 | 状态 | 证据 |
|---|---|---|
| 通过登录用户创建 Server Project 并原子建立 Owner | 已实现 | C2 PG/API 集成测试 |
| 活跃 Membership 唯一、每项目单 Owner | 已实现 | partial unique indexes、PG/API 集成测试 |
| 成员查询、加入、退出、移除、改角色 | 已实现 | Session 保护 API；退出 Owner 会拒绝 |
| Email 邀请、过期、接受、拒绝、撤销、重发 | 已实现 | C2 PG/API 集成测试；没有正式邮件发送 |
| Owner 转让与历史 | 已实现 | Project 行锁事务、并发转让及回滚集成测试 |
| Owner 删除项目 | 已实现 | 先锁 Project 并验证当前 Owner；级联清理项目成员/邀请；存在转让历史时拒绝硬删除 |
| Admin / Editor / Viewer 管理边界 | 已实现 | 服务端 Membership API 策略与集成测试 |
| 最小 Server Mode 成员管理 UI | 已实现 | `/#members`；Chrome 测试及 UI 截图检查 |
| Local Mode 回归 | 已验证 | `npm test` Local 测试套件 |
| C3 全业务 API 授权、IDOR 防护 | 未实现（本阶段明确排除） | 后续阶段 |
| Server Mode 主工作区接入 PG Service Graph | 未实现（本阶段明确排除） | C4 / 后续产品阶段 |

## API

- `POST /api/v1/projects`、`GET /api/v1/projects`
- `DELETE /api/v1/projects/:projectId`（Owner only；有 Owner 转让历史时返回 409）
- `GET /api/v1/projects/:projectId/members`
- `POST /api/v1/projects/:projectId/members/invitations`
- `GET /api/v1/projects/:projectId/members/invitations`
- `POST /api/v1/projects/:projectId/members/invitations/:invitationId/resend`
- `DELETE /api/v1/projects/:projectId/members/invitations/:invitationId`
- `POST /api/v1/invitations/accept`、`POST /api/v1/invitations/decline`（Token 在 JSON body）
- `PATCH /api/v1/projects/:projectId/members/:membershipId/role`
- `DELETE /api/v1/projects/:projectId/members/:membershipId`、`DELETE /api/v1/projects/:projectId/members/me`
- `POST /api/v1/projects/:projectId/ownership/transfer`
- `GET /api/v1/projects/:projectId/ownership/history`

成员变更基于 C1 Cookie Session 得到的 `userId/email`；变更请求验证 C1 CSRF token 与可信 Origin。端点不接受前端 `userId`、角色或 Owner 身份作为授权事实。

## 未覆盖

- 本阶段没有切换 Local Service Graph 或 IndexedDB，不代表 Server 项目业务资源已由 API 全面保护。
- 没有正式邮件供应商，也没有浏览器完整执行第二用户接受/拒绝的流程；Invite/accept/decline 路径由真实 PG/API 集成测试覆盖。
- 没有项目归档 API。所有权变更历史由 006 的 `ON DELETE RESTRICT` 保留；发生过 Owner 转让的项目不能硬删除，需后续提供归档/生命周期策略。
- C3 全量 API Authorization、资源级 IDOR 防护及四个内容角色对 Agent/Canvas/Workflow 等业务 API 的执行拦截不属于本阶段。
