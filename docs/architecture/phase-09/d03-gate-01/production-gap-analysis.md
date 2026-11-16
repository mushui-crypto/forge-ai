# 生产差距与风险矩阵

Implemented 表示代码，Fixture Verified 表示隔离替身验证，Integration Verified 表示限定真实集成。Production Ready 需另具目标环境验收与批准。本轮无新 Production Ready。Blocked、Deferred 表示治理状态，Unknown 表示证据缺失。

| 能力 | 当前状态 | 已有证据 | 缺口 | 风险 | 解锁条件 | 建议阶段 |
|---|---|---|---|---|---|---|
| Plan、发布和来源 | Fixture Verified | [E05](../../../../scripts/d03-e05-lineage.test.mjs) | 长历史容量、逐字段归因 Unknown | P1 | 规模回归，旧记录缺口明确 | V01 |
| Proposal 生成和采纳 | Fixture Verified | [链路 B](integration-matrix.md) | 真实质量、费用、授权策略 Unknown | P0 | 允许的 Text 样本、严格 Schema、现有确认与审批 | V03 |
| Plan Task／Batch 有偿执行 | Blocked | [Fixture 入口](../../../../server/src/modules/production-plans/fixture-execution.ts) | 正式预检，外部素材的 Chrome 缺口 | P0 | V02 验收；同版本确认及并发安全；产品授权 | V02 |
| Canvas 普通入口真实 Text | Implemented | [启动组合](../../../../server/src/index.ts)、[旧 D2](../d2-final-development-acceptance.md) | 当前候选同 Run 真实证据 Unknown | P0 | 获批 Text 样本、回写与恢复、同链计数对账 | V03/V04 |
| 候选/选择保留 | Fixture Verified | [专项](../../../../scripts/d03-d-results.test.mjs) | AssetVersion 软删除竞态，批次只读最近 40 条 | P1 | 引用与保留规则可重放、历史可追溯 | V01/V04 |
| Text Promotion | Integration Verified | [旧 D2](../d2-final-development-acceptance.md) | 仅旧隔离环境单样本；目标资格 Unknown | P1 | 目标环境鉴权、幂等、固定版本读回 | V04 |
| Image Promotion | Blocked | [P0-02](../p0-02-l1-personal-acceptance.md) | 目标机 cgroup、并发/OOM/监控、对象恢复 Unknown | P0 | 独立实机媒体资格及产品许可 | V05 |
| 开关、额度和账单 | Fixture Verified | [P09-D](../../../../scripts/p09-d-model-safety.test.mjs) | 并发为进程级，跨实例共享额度及账单 Unknown | P0 | 单实例资格约束或中心化额度；无重复调用、缺用量不视为零 | V01/V03 |
| Worker／PG／对象存储运维 | Blocked | [架构实况](architecture-audit.md)、[部署比较](deployment-options.md) | 目标负载、备份、恢复与反代 Unknown；B04 波动 | P0 | 目标故障、PG/对象一致性和回退演练 | V01/V06 |
| 权限、隐私与日志 | Fixture Verified | [授权](../adr/04-server-api-authorization.md)／[隐私](../adr/05-workflow-data-privacy.md) | 真实出站、生产 Cookie、秘密管理、保留 Unknown | P0 | 隔离反代和出站验收、去敏日志、权限复查 | V01 |
| Agent 自主执行 | Deferred | [链路 E](integration-matrix.md) | 缺批准权限和结果控制策略 | P1 | 先走人工 A～D，另行产品/安全审批 | V07 |
