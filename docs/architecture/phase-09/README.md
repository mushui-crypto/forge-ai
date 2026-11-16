# P09｜Canvas × Workflow 架构与契约

## 2026-11-17｜Image Promotion 当前状态

| 范围 | 状态 |
| --- | --- |
| P0-02D 隔离工程验收 | **Completed**。七项隔离硬门禁已通过，[PR #33](https://github.com/mushui-crypto/forge-ai/pull/33) 已合并。 |
| 本地开发与功能联调 | **Allowed**。P0-03 可在具备隔离 Worker 的本地 Linux 环境使用正式 Promotion 路径。 |
| L2 正式生产发布 | **Pending Deployment**。目标部署待核验，正式发布授权待批准，生产流量继续关闭。 |

[门禁与运行条件](image-promotion-v1-mvp-production-release-gate.md) · [生产部署核对清单](p0-02d-l2-acceptance/08-production-deployment-checklist.md)。以下 Image Promotion 状态为当时的验收快照。

## 2026-11-17｜P0-02D 隔离工程验收收尾

七项隔离夹具硬门禁通过，**P0-02D Isolated Engineering Acceptance — Completed**。Image Promotion 正式发布仍为 **No-Go / Pending L2 Gate Review**，待目标部署证据核对与正式批准。P0-03 可独立开发。 [收尾矩阵](p0-02d-l2-acceptance/02-evidence-reuse-matrix.md) · [正式部署清单](p0-02d-l2-acceptance/08-production-deployment-checklist.md)

## 2026-11-17｜P0-02D Mac 等效夹具补证

已完成一次性隔离夹具的业务烟测、CLI 恢复、ingress 停启及 API socket 配置回滚。Image Promotion 仍为 **Pending L2 Gate Review**，待最终部署配置确认和剩余停用／回退范围补证。 [更新后的验收矩阵](p0-02d-l2-acceptance/02-evidence-reuse-matrix.md)

## 2026-11-16｜P0-02D L2 最小验收

Image Promotion **Pending L2 Gate Review**，建议 **No-Go**。目标环境未提供，已完成离线证据映射和 Runbook。生产发布授权待独立评审。 [目标审计](p0-02d-l2-acceptance/01-target-environment-audit.md) · [硬性门禁](p0-02d-l2-acceptance/02-evidence-reuse-matrix.md) · [发布建议](p0-02d-l2-acceptance/06-l2-release-decision.md)

## 2026-11-16｜Image Promotion V1.0 发布准入

V1.0 目标为 **L2 MVP Production**，Image Promotion **Pending L2 Gate Review**。P0-02C **Completed**，L3 Scale Production **Deferred**。下列旧可靠性口径和门禁结论保留为历史记录。 [L2 发布门禁](image-promotion-v1-mvp-production-release-gate.md)

## 2026-11-14｜可靠性口径（历史）

Phase 09 采用 **L1 Personal**。P0-02A **Passed**，当前必验已完成；P0-02B **Deferred**，生产图片 Promotion 发布 **Blocked**。D3 正常 Server 真实 Provider 已通过。以下 2026-11-13 状态供追溯。 [可靠性验收](p0-02-l1-personal-acceptance.md) · [D3](d3-normal-server-integration.md)


> C03 Development Acceptance **Accepted / Closed**，同 Run Chrome 5/5。预置可执行 v2 Definition，正式 UI 从 Canvas 绑定开始。E1-B / Review 继续 Deferred，生产发布 Blocked。 [C03 最终验收](c03-final-development-review.md)。下方复审与原记录保留为历史。

> **C03 复审（2026-11-13）：** C03-ENG 以固定版本 Text 非审核导出为当前交付范围。E1-B / Review **Deferred**，事后审核、Approved 和 Review ID 作为交付前置均 **Superseded**。Text API/PG 闭环通过，C03 保持开放，待确认 v2 入口并补同 Run Chrome 串联。 见 [C03 最终开发验收复审](c03-final-development-review.md)。下文相关旧门禁保留为历史。

**当前验收状态（2026-11-13）：** C02-04B **Development Acceptance：Accepted / Closed**，**Production Release Gate：Blocked**。P0-02 生产安全门禁 **Open**；decoder OOM 端到端恢复 **Not Verified**，不再阻断开发。D1 开发验收 **Accepted / Closed**，C03-ENG Text 已获[部分链路证据](c03-text-fake-acceptance.md)。G03 **Accepted / Closed**。见 [G03 非生产审查报告](g03-architecture-review.md)。见 [Phase 09 状态总表](acceptance-status-2026-11-13.md)和[当前实施计划](implementation-plan.md)。下方早期状态保留为历史检查点。

2026-11-13 后续修复：[DP-06 固定输入 Simulation 继承修复](dp06-simulation-inheritance-fix.md)。本轮获得最小修复授权，修复 Operation 创建时遗漏的固定 AssetVersion 快照来源；原失败断言保留，增加纯真实/混合/节点与版本隔离回归。最新验证以修复报告为准，下方失败记录保留为历史；D1/C02-04 生效门禁和媒体 fail-closed 不变。

2026-11-13 最新补证：[C02-04A 开发门禁最终验收报告](c02-04a-development-gate-final-report.md)。产品已原则批准恢复策略收敛、A/B 与叙事 Text 首版方向；具体 TR/接口/依赖例外未正式确认。新增测试发现固定资产 mock 输入未继承 Simulation，当前 **Blocked**；双轮以报告/机器记录为准。D1/C02-04 生效状态、媒体 fail-closed 及后续阶段限制不变。下方此前范围待批文案保留为历史，不覆盖最新原则方向。

2026-11-13 最新评审：[D1 策略落实与 C02-04 分范围门禁](c02-04-scope-gate-review.md)、[待审 DP-01～08 对照](acceptance-matrix.md)、[风险与决策](risks-and-decisions.md)。产品失败原则已确认，技术/门禁未批准；A/B 仅待批范围标签，建议 A 仅 Text 叙事文件资产，B 保持媒体资格前置。D1/C02-04 状态不变，不启动业务实现或后续阶段。

2026-11-13 专项补充：[D1 非媒体证据收敛](d1-nonmedia-convergence.md)、[C02-04 接口与事务待审方案](c02-04-technical-review.md)。D1 仍 Implementation Complete / Acceptance Blocked，媒体 fail-closed；C02-04 仍 Blocked，本文档入口不构成实施授权。

状态：P09-A 五份 ADR 已于 2026-11-11 获产品负责人批准；P09-B01 契约实现见 [实施记录](b01-implementation.md)；P09-B02 持久化/队列原语见 [实施记录](b02-implementation.md)；B03 Execution API 见 [实施记录](b03-implementation.md)；B04 Scheduler 与 Fake 节点执行闭环见 [实施记录](b04-implementation.md)。

审查基线：仓库 `main` 与 `origin/main` 均指向 `f58e61f`（P08.5 final integration）；该提交是当前 HEAD 的祖先。当前工作区有未提交 Canvas/UI/service-access 改动和未跟踪原型/集成文件。它们已保留。审查未发现这些差异改动 P04.5 冻结领域类型、Workflow Service、数据库迁移或 Server API。

本目录区分实际实现、可复用能力、建议的最小扩展及未实施目标。代码和测试是能力判断依据；旧阶段文档若与当前代码冲突，以代码为准。Graph v2 与 Registry 的批准边界由五份 ADR 固定；本目录同时标明已实现与未实现范围。

## 初始架构审查结论（历史快照）

- Local Mode 已有统一 Canvas / Asset / Workflow / TaskRun Service 与 Repository。Canvas 对象可引用固定 Material、Asset、AssetVersion；Workflow Service 支持带 DAG 校验、定义 revision、运行快照、NodeRun、TaskRun 联动、审核等待和可恢复幂等操作。P09 不需要再造 Workflow Runtime。
- Server Mode 有项目隔离的 Canvas、Asset/Version、Material/Object Storage、Workflow Definition 与 Execution 读取/保存仓储，也有服务端 Agent Task Runtime 和 TokenBox Adapter。Server Workflow Execution 的创建/推进 API 仍未开放；Review 只有查询；Export 可保存请求/快照但没有二进制生成/下载闭环。
- Canvas 当前是 DOM 对象 + CSS 变换的编辑器，不是 Graph 编辑器。无端口、可持久化边或节点 Registry；页面装饰连线不代表领域关系。
- 推荐以现有 `CanvasDocument` / `CanvasObject` 承担可视布局与素材引用，以现有 `WorkflowDefinition` 承担可复用执行节点和边，以现有 `WorkflowExecution` / `WorkflowNodeRun` / `TaskRun` 承担运行事实。画布只投影 Definition 的节点和边，不另建第二套执行图或 Runtime。最小的布局到 Workflow Node 绑定扩展须先经 ADR 冻结。
- 不新增 React Flow / Rete.js 依赖。本阶段建议保持 DOM Canvas，先由独立 Graph Adapter 映射领域定义；P09-C 前做小型技术验证后再决定用 SVG overlay 或节点库。

## 文档索引

1. [当前状态审查](current-state-audit.md)
2. [Canvas / Workflow 架构](canvas-workflow-architecture.md)
3. [Graph 契约提案](graph-contract.md)
4. [Node Registry 提案](node-registry.md)
5. [执行与恢复设计](execution-design.md)
6. [资产集成](asset-integration.md)
7. [Server API 差距](server-api-gap.md)
8. [UI/UX 交互方案](uiux-interaction.md)
9. [P09-B 至 P09-F 计划](implementation-plan.md)
10. [验收矩阵](acceptance-matrix.md)
12. [P09-B02 持久化与队列实施](b02-implementation.md)
11. [风险与待决策](risks-and-decisions.md)

## 推荐冻结的边界

1. 不修改 P04.5 现有稳定类型的语义，不建立平行 TaskRun、NodeRun、AssetVersion、Material 或 Workflow Runtime。
2. P09 需要端口与关系类型时使用显式版本化定义（建议 Workflow Definition v2），读取旧 revision 时适配为 v2 视图，不原地回写旧数据。
3. 工作流图边以 Workflow Definition revision 为唯一权威；Canvas 负责节点位置、尺寸、分组、视口和对象呈现。`reference` 边不进入依赖调度；数据边与执行依赖边须做环路检查。
4. 运行快照固定 Definition revision、节点参数、输入 AssetVersion ID、Provider/Tool capability 标识和运行范围；编辑后续 Definition 不改变已创建的 Execution。
5. Local / Server 继续通过同一领域语义的 Service Port 分开组合。Server Workflow Runtime 由复用/扩展现有后端 Service 实现，不把 Local Mock 当作 Server 能力。

## 本次范围

该段记录于 P09-A 文档阶段；后续 B01/B02 已有独立实施记录。

## P09-A-R1 决策索引

状态：五份 ADR 均 Approved（2026-11-11）。审批表示合同获准，不表示所有阶段已实现。

- [Canvas Workflow Binding](adr/01-canvas-workflow-binding.md)
- [Workflow Definition v2](adr/02-workflow-definition-v2.md)
- [Execution State & Recovery](adr/03-execution-state-recovery.md)
- [Server API & Authorization](adr/04-server-api-authorization.md)
- [Workflow Data Privacy](adr/05-workflow-data-privacy.md)
