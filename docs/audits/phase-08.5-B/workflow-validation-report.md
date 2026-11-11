# Workflow PostgreSQL Repository Validation

## 已修复

- Definition 写入校验节点/边 ID 唯一且非空、节点类型与 JSON 参数合法、边端点都存在、图无环；Definition revision 只追加，不覆盖历史。
- Execution 写入必须找到相同 Project 下正式 `workflow_definition_revisions(project_id, definition_id, revision)`，并比较 Definition 快照。
- Execution 必须找到同 Project TaskRun，且 `contextSnapshot` 与保存的 TaskRun 快照完全一致。
- 新 Execution 的 Asset/AssetVersion 引用校验 Project、Asset 所属关系和持久化 Version 快照；跨项目、不存在或已删除资源均拒绝。
- NodeRun ID 唯一并校验执行/节点关系、状态、attempts 和 refs 基本形状；Execution 与 NodeRuns 在同一事务。

## PostgreSQL 测试

真实 PG 集成覆盖：合法图及历史 revision、循环非法图、错误 Definition revision、错误/缺失 TaskRun、错配 TaskRun 上下文、真实跨项目 Asset/Version、跨 Project Repository scope、Execution+NodeRun 回滚、并发 revision 冲突、后续 Definition 更新后旧 Execution 快照仍保留、Asset 永久删除后执行快照可读。

结果：`npm run test:postgres` 通过；全套 `npm test` 3 次均 184/184 通过。

## 尚未覆盖

- 生产负载、多实例压力、长期归档容量及备份恢复未测。
- Workflow API 尚未接入 PG Repository；本报告不授权开放云端执行。
