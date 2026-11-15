# ADR P09-04｜Server API & Authorization

决策状态：**Approved**。产品负责人批准日期：2026-11-11；批准不等于实施完成。

## 背景

现有 P04.5 领域合同与 P08.5 服务端基础必须保留，P09-A 尚有契约空白。

## 问题

需要明确 Server API & Authorization 的唯一权威、版本和恢复边界，避免实现阶段自行改变合同。

## 候选方案与对比

全局 runs API vs 项目嵌套 execution API。嵌套 API 与现有归属校验一致；全局路径增加误用风险。

## 推荐方案

沿用项目作用域 /api/v1/projects/:projectId/workflows/executions；保持现有角色策略。

完整字段、状态和校验规则以 [R1 详细合同](../server-api-gap.md) 的 R1 章节为准。

## 兼容性影响

旧记录保持原文、旧 revision 和快照；先部署兼容 reader/validator 再启用新写入。Local 与 Server 分别组合，禁止跨模式回读。需要扩展的持久字段仅在后续批准后追加迁移，不修改已应用 SQL。

## 风险

旧客户端可能丢弃新字段；新增写入必须 capability gate，旧 writer 对 v2 返回 UNSUPPORTED_SCHEMA。权限、幂等和恢复必须同时覆盖 API 与 Repository 测试。

## 决策状态

Approved，产品负责人已于 2026-11-11 批准。批准此文档不等于功能已实现或测试已通过。
