# 未决问题

## 后续阶段

1. **C3 API Authorization / IDOR：** 当前角色定义尚未接入 Agent、Canvas、Workflow、Asset、Review、Export 等业务 API，Viewer 无法靠 C2 Membership 自动阻止这些路由。任何云端业务资源接入前需完成 C3。
2. **Server Mode Workspace：** 当前增加成员管理单页和 Project API；没有把现有工作区 Service Graph 接到 PostgreSQL，也没有 Local→Server 导入。
3. **Project 生命周期：** Owner 可删除未转让项目，已有 Owner 转让历史时硬删除被拒绝；尚无归档 API。产品需决定已转让项目的归档/保留策略。
4. **邮件/邀请交付：** 没有正式邮件服务。开发链接包含 Token，需由操作者安全转交；接受页面提供 Token 输入。

## 未做测试

- 两个 Owner 转让之外的高并发压测、accept/revoke 同时竞争、PG 网络/故障恢复注入。
- Chrome 自动化未覆盖窄屏设备、键盘流程、完整二用户 UI 邀请响应和确认对话框。
- C3 角色对内容生成/读写 API 的权限拒绝尚未实现，不能将此列为 C2 通过项。

## 需要产品/架构决策

- 项目归档与硬删除策略；如何保留 ownership transfer history 后删除项目内容。
- Server Mode 主 Workspace 接入和邀请链接在正式环境的传递/域名策略。
- C3 何时批准以及是否要求数据库行级授权或逐路由 Service Policy。

本阶段没有发现需要改动冻结 D1–I1 契约的缺口，也没有擅自创建 ADR 或修改 Local 数据结构。
