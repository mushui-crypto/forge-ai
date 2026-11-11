# Unresolved Issues

## Final Closure 状态（2026-11-10）

本轮发现的四类 P08.5-B 问题均已修复并通过真实 PostgreSQL 集成测试：Workflow 图/快照/引用校验、Review 关系与原子决策、Export 来源与 Material 关系/历史快照、连接池错误统一映射。

### 不属于 P08.5-B 的技术债

- Identity 与 Project Permission 尚未实现；`actorId` 仍由调用层提供，Repository 不承担成员授权。不得开放云端业务写入；属于后续 P08.5-C。
- HTTP API 尚未连接 PG Repository；Service Graph 保持 Local。
- Material/Export Blob 未存 PostgreSQL，对象存储和下载授权未实现。
- 生产备份恢复、多实例压力、数据库观测和归档清理策略未验证，不在本轮扩大基础设施。
- Final Regression Closure 已完成。本轮更新 D1 与 Canvas Agent 浏览器脚本的过时定位器后，Asset Lifecycle、Canvas Agent 目标场景通过。
- 旧 H1 完整 Schema Upgrade 浏览器测试仍在 fixture 的 ExportRecord 创建阶段返回 `STORAGE_UNAVAILABLE`，没有进入 Export UI；P08.5-A clean-main 已记录。独立 fresh-profile Export UI 专项已通过原文件与 ZIP+manifest 下载、刷新和历史来源追溯。
- P045-B04 的 Canvas `REVISION_CONFLICT` 仍是 P08.5-A clean-main 基线失败，另行跟踪。
- API 停机时 Vite Proxy 返回非 JSON 500，API Client 映射为安全通用 `INVALID_RESPONSE`，重启恢复正常；错误没有清晰标成连接中断。属于 P08.5-A API Client/Proxy 的 UX 精度问题，与 P08.5-B PostgreSQL Repository 无关。
- 本轮没有发起 Live TokenBox 请求；ModelInvocation/Usage 的浏览器展示未验收，不能把 Mock Agent 结果作为模型调用记录证据。

## 架构待办（不阻塞 P08.5-B Repository 验收）

- `ProjectContext`、Canvas、Task 等基础实现还没有与现有 IndexedDB Repository 共享正式端口；Service Graph 仍完全使用 Local Mode。
- 现有 IndexedDB Repository 没有共用存储无关接口；按 ADR-001 暂不改变冻结契约，未来逐领域切换前必须另立端口/API ADR。
- 数据库错误已脱敏映射，但完整 `AsyncResult` 错误码/状态映射需在逐业务适配时定义。
- Journal 持久化和查询恢复依据已建 Schema；自动恢复扫描与安全重启不在本阶段。
- H1 Schema Upgrade fixture 与 P045-B04 的既存浏览器失败仍待独立排期；本轮 D1 Asset UI 已通过更新后的定位器复测。

## 产品/架构决策（不阻塞本阶段）

1. 是否允许跨 Project 移动正式数据，或 Project ID 是否永久固定为租户边界。
2. Asset 永久删除后，版本 tombstone 保留多久，以及是否需支持按 tombstone ID 导出。
3. 云端模式下材料 Blob 与 metadata 的补偿及清理策略。
4. 初期启用 Server Persistence 时按项目切换还是按用户切换；切换前如何冻结本地写入。
5. PostgreSQL 数据库连接配置由后续部署环境注入的具体密钥管理方式。

## 风险

- 当前表采用业务列 + JSONB 快照，未来查询型字段变化需要新增显式列/索引并迁移，不宜直接在已发布迁移文件上修改。
- 本阶段没有云部署、备份恢复演练或性能容量结论；本地容器通过不代表生产可用。
- npm audit 的 10 项 moderate findings 已追溯为 dev-only minimatch 单一 advisory；风险及未升级理由见 [dependency-audit-report.md](./dependency-audit-report.md)。
- Tool Invocation 的 JSON 保存必须由上层确保不写入 API Key、授权头或过量敏感提示词；数据库层只保证错误不回显 SQL/凭据。
