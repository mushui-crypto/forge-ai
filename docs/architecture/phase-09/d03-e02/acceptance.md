# D03-E02 验收矩阵

| 验收点 | 结果与证据 |
|---|---|
| E01 上下文和固定版本 | `d03-e01-context.test.mjs` 覆盖三工具。E02 HTTP Fixture 验证 Brief 注入文本保持数据，未确认草稿未进入模型上下文，未知版本拒绝。 |
| create 与 adjust | `d03-e02-proposal.test.mjs` 验证新增预览、局部更新、受影响任务和固定 Workflow 引用。 |
| 结构、依赖和任务身份 | 同一专项覆盖无效 JSON、额外动作、环、缺失依赖、重复变更、删除仍被引用的任务，以及显式修复依赖后的合法删除。 |
| 权限和项目隔离 | 同一专项覆盖匿名、viewer、主动撤权、额外项目字段、跨项目 Plan 和既存的跨项目 Workflow。 |
| 并发、幂等、取消、恢复 | 同一专项覆盖缓存重放、载荷冲突、同键竞态、超时、客户端中断、独立服务实例无缓存时拒绝重派。 |
| 生产数据副作用 | HTTP Fixture 在用例前后对比 Plan 快照及 Proposal、正式版本、Run、Task、AssetVersion、Material Reference、Selection 等计数。收据只保留占位标志。 |
| D03-A～D 与 P09-D | 见[测试结果](test-results.md)。 |
| Deferred | 产品页面渲染和采纳控件、持久 Proposal、审批、Draft 写入及正式版本发布；已有 API 提供只读预览数据。 |
| Blocked | 付费 Provider、自动执行、正式迁移及 Image Promotion 均保持原门禁。 |
| 风险 | 预览重启后不可恢复，已占位的请求不会自动重派。生成时的目录和执行资格可能随后变化。E03 必须重验。 |
