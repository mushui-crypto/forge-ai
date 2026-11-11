# Membership 实施报告

## Schema

`005_project_membership.sql` 新增：

- `project_memberships`：Project/User 外键、角色与状态 CHECK、Project 内活跃 User 唯一索引、活跃 Owner 唯一索引。
- `project_invitations`：指定 Project、规范化邮箱、Admin/Editor/Viewer 角色、Token SHA-256 摘要、状态、邀请者/接受者、到期和响应时间；一个项目和邮箱只能有一个 pending 邀请。
- `project_ownership_transfers`：不可覆盖的转让事件和双方 User 外键。

`006_preserve_project_ownership_history.sql` 将转让历史对 Project 的 FK 改为 `ON DELETE RESTRICT`。005/006 已应用；001–004 未改。

## 行为

- 新建 Server Project 时，在 PostgreSQL 单事务内写入 Domain Contract 对应的 Project、初始空 ProjectContext 和 Owner Membership。
- 项目成员写入由 `MembershipService` 执行。活跃重复 Membership、Owner 移除/退出和跨项目 Membership 操作均拒绝。
- 正常移除与主动退出采用 `removed` / `left` 状态保留成员历史，不删除历史行。
- 角色只能是 `owner`、`admin`、`editor`、`viewer`；新邀请不能授予 Owner。
- 角色调整与所有权转移使用 Membership 行和数据库唯一约束保护 Owner 状态；转让在一笔 PostgreSQL 事务内降级原 Owner、升级目标成员并写入历史。

## 组件边界

新增代码在 `server/src/modules/membership/`，路由由现有 C1 API Router 装配，持久化通过 PostgreSQL；没有让 React UI、画布或 Agent 直接访问数据库/模型供应商。Local Mode 继续使用原 IndexedDB 和 Mock Runtime。
