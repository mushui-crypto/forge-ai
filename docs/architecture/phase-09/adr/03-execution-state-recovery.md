# ADR P09-03｜Execution State & Recovery

决策状态：**Approved**。产品负责人批准日期：2026-11-11；批准不等于实施完成。

## 背景

现有 P04.5 领域合同与 P08.5 服务端基础必须保留，P09-A 尚有契约空白。

## 问题

需要明确 Execution State & Recovery 的唯一权威、版本和恢复边界，避免实现阶段自行改变合同。

## 候选方案与对比

独立图引擎 vs 现有 Runtime 扩展。现有模型保留审批、幂等与来源；新引擎造成双重状态权威。

## 推荐方案

保留既有领域状态；统一调度边界扩展 Workflow job；终态重试新 TaskRun/Execution。

完整字段、状态和校验规则以 [R1 详细合同](../execution-design.md) 的 R1 章节为准。

## 兼容性影响

旧记录保持原文、旧 revision 和快照；先部署兼容 reader/validator 再启用新写入。Local 与 Server 分别组合，禁止跨模式回读。需要扩展的持久字段仅在后续批准后追加迁移，不修改已应用 SQL。

## 风险

旧客户端可能丢弃新字段；新增写入必须 capability gate，旧 writer 对 v2 返回 UNSUPPORTED_SCHEMA。权限、幂等和恢复必须同时覆盖 API 与 Repository 测试。

## 决策状态

Approved，产品负责人已于 2026-11-11 批准。批准此文档不等于功能已实现或测试已通过。

## 已批准补充决策｜2026-11-11 P09-B04

原决策要求 job 内串行执行且不创建伪 Agent Plan。产品负责人批准改为：job 内依赖已满足的节点可按可配置上限并发，共享 snapshot/lease/fencing，节点 attempt 与恢复证据独立持久化；取消/失败停止新 dispatch，不创建逐节点 job。

允许空步骤 Workflow Compatibility Plan 作为 Task/TaskRun 兼容快照，明确来源并关联 Execution，不创建 Agent Job、不进入 Agent Worker、不调用 LLM、不参与 DAG。历史不变。原因：满足 B04 并行验收并兼容既有必填 plan 合同；影响范围为 B04 服务端实现。非 Agent TaskRun 去 Plan 强依赖留待后续重构。详见 execution-design.md B04 修订。
