# C03 最终开发验收复审报告｜2026-11-13

## 最终验收｜2026-11-13

**C03 Development Acceptance：Accepted / Closed。** 产品确认可预置有效可执行 v2 Definition，并以正式 Canvas 绑定为 UI 起点。Definition 创建和编辑超出本次退出范围。旧复审阻断已由范围确认和同 Run Chrome 实测解除。下方原复审保留为历史。

Chrome 同 Run 专项 **5/5**，以已有隔离 PostgreSQL、正式 API 和测试专用 Fake Executor 执行。预置项目、未绑定 Canvas 对象及 v2 Definition。Chrome 通过实际控件写入绑定，检查并启动唯一 Execution，查看成功节点及 Attempt，再在对应 Workflow Run 上保存 Text Output。正式 API 和 PostgreSQL 复核 TaskRun、Batch、Output、Receipt、Material、固定 AssetVersion、Export 与文件标识。下载实际落盘，Review 快照为空。

Chrome 文件为 **12 字节**，SHA-256 为 `9eeea5662701c80d5afed8de8e464dff29c261c62bf87b02fc9e004bf3baf134`，与 Output 的 UTF-8 编码、Material 和 Export 元数据一致。下载头指向同一 Output、Receipt 和固定版本。页面完整刷新后，Chrome 回读同一 Run、已保存版本与可下载 Export，记录数不变。旧版固定性另复用资产 head 推进到 v2 后仍下载 v1 的 API/PG 证据。

测试脚本早期遇到重复导航标签定位和刷新卸载竞态，修正脚本后整链通过。测试无未捕获 Chrome 异常。该轮不代表 Workflow Editor、真实模型或生产发布验收。

[同 Run Chrome 结果与完整标识](c03-text-chrome-evidence-2026-11-13.json) · [Chrome 脚本](../../../scripts/p09-c03-text-browser.mjs) · [固定 v1 API/PG 证据](c03-text-evidence-2026-11-13.json)

G03、D1、E1-A 和 C02-04B 开发均维持 Accepted / Closed。E1-B / Review 继续 Deferred，P0-02 Open，Production Release Blocked。下一项建议按原顺序确认 D2 首个受控真实模型节点的范围及执行授权，复用 D1 Output Commit 和既有资产交接。图内 save-asset、Workflow Editor 及 G03 维护项按各自范围登记。


**建议 In Progress / Blocked for Development Acceptance。** C03-ENG Text 的正式 API / PostgreSQL 闭环已通过。当前阻断是同一次 Run 缺少正式 UI 到下载的串联证据，以及历史计划中的「正式 UI 创建可执行 v2 Definition」与已批准的 Studio v2 编辑延期之间需要确认验收入口。E1-B / Review 不作为 C03 开发前置。

## 产品决策与冻结条款

当前工具无法访问 [Notion 路线图原页](https://app.notion.com/p/411ac9046c55812aa3c6cdbab9339cdb)，未能核验远端最新版本。复审依据用户确认的 2026-11-13 决策和仓库已同步的产品记录。PC-05 中的事后审核、Approved 导出、Review ID 与 E1-B 作为普通交付前置均为 **Superseded**。Review 实现、历史、可空快照字段和执行中必要安全审批继续保留。 [实施计划历史决策](implementation-plan.md) · [风险与决策](risks-and-decisions.md) · [资产集成](asset-integration.md)

对照 R1-03、R1-04、R1-05 与 Phase 09 ADR，已核查条款中的执行中审批、字段权限、固定引用和审计保留继续适用。未发现独立冻结条款要求 E1-A Text 导出先取得事后 Approved 或 Review ID。历史 C03 计划的相关要求属于规划与产品门禁。Server 代码中 Review 写入仍为能力未开放，Text 导出按固定版本、项目权限、来源及真实字节校验，兼容的 Review 快照可为空。 [执行合同](execution-design.md) · [API 合同](server-api-gap.md) · [路由](../../../server/src/api/business-router.ts#L386) · [Text 导出校验](../../../server/src/modules/server-mode/text-export.ts#L16)

## 当前开发范围

C03-ENG 使用测试装配的 Fake Executor，通过正式 Canvas 绑定与执行入口、固定 Definition revision、Run/TaskRun/Attempt 状态与历史，完成真实 Output Commit、事后 Text Promotion、固定 Material/AssetVersion 与 Canvas 引用，以及 E1-A UTF-8 下载。按适用范围保留三类连线、版本隔离、权限和撤权、来源与摘要、刷新和恢复、取消与安全重试门禁、键盘与窄屏操作。

E1-B / Review、媒体或高级导出、图内 save-asset、D2 真实模型、P0-02 及生产发布另行跟踪。C02-04B 媒体 Promotion 的既有验收可复用为其自身证据，当前无获批的媒体导出开发范围。

## 证据矩阵

| 条件 | 证据及复核结果 |
| --- | --- |
| E2E-01 · v2、固定 Binding、三类 Edge | C02-02 真实 Chrome 证据覆盖三类连线、非法边、编辑、撤销和窄屏。C03 Text fixture 通过 Repository 准备 v2 Definition 和绑定，通过真实 Canvas 命令启动。当前 Server 工作台新建按钮提交空的 Definition，未提供可执行 v2 图的完整 UI 创作入口。现有证据支持「从已存在的 v2 开始」。 [C02-02](c02-02-canvas-visual-connections.md) · [fixture](../../../scripts/lib/p09-c02-03-fixture.mjs) · [Server UI](../../../src/server-mode/ServerModeWorkspace.tsx#L255) |
| E2E-02、03 · Run、状态、刷新与 revision | C02-03 Chrome 覆盖 Canvas 启动、状态、历史及刷新；G02 和 C02-03 保留固定版本与旧运行的证据。C03 Text 核对实际 Canvas 启动、绑定 revision 和 Run 关系。现行 Run 快照无独立 Canvas 来源字段。 [Chrome 结果](c02-03-evidence/browser-results.json) · [G02](c02-g02-binding-revision-upgrade.md) · [C03 测试](../../../scripts/p09-c03-text.test.mjs) |
| E2E-04 · Output → AssetVersion → Canvas | 同一真实 Run 的 Execution、TaskRun、Batch、NodeRun、Attempt、Output、Material、Receipt 和 Version 由测试逐项核对；Canvas PATCH 固定 v1，API 重启后回读一致。A 和 G03 Chrome 分段覆盖资产化及查看版本。 [C03 机器记录](c03-text-evidence-2026-11-13.json) · [C03 断言](../../../scripts/p09-c03-text.test.mjs) · [G03 Chrome](g03-closeout-browser-results.json) |
| E2E-05 · 事后审核 | **Superseded / Deferred**。历史三种审核决定用例和数据原样保留。 |
| E2E-06 · 固定版本导出与真实下载 | C03 下载 12 字节，SHA-256 为 `9eeea5662701c80d5afed8de8e464dff29c261c62bf87b02fc9e004bf3baf134`。v2 成为 head 后仍下载 v1，下载头回指原 Output、Receipt 和 v1。E1-A Chrome 独立验证固定版本选择、下载、刷新、撤权和窄屏。原 E2E-06 的审核前缀与超出 E1-A 的 ZIP manifest 不适用于当前 UTF-8 原文件。 [C03 机器记录](c03-text-evidence-2026-11-13.json) · [E1-A Chrome](e1a-evidence/browser-results.json) |
| E2E-07、08 · 幂等、恢复、权限 | C03 同键重放返回原 Receipt/Version，Viewer 写入拒绝，API 重启后数据一致。G03 Chrome 覆盖响应丢失及刷新后同键恢复。E1-A API 覆盖角色、跨项目、撤权及损坏拒绝；C02-03 与基线 Chrome 覆盖角色和模式隔离。复用现有专项。 [G03 Chrome](g03-closeout-browser-results.json) · [E1-A API 断言](../../../scripts/p09-e1a-text-export.test.mjs) · [C02-03](c02-03-canvas-workflow-execution.md) |
| E2E-09、10 · 实际 UI 与 Fake 来源 | 分段 Chrome 已验证 Canvas、Promotion、Export 的实际控件及适用键盘、窄屏场景。C03 测试使用 test-only Fake，核对持久化 Simulation 与下载头。尚无同一 Chrome 会话从 Canvas 操作一直走到该 Run 文件下载的可追溯记录。 [C02-02](c02-02-canvas-visual-connections.md) · [G03 Chrome](g03-closeout-browser-results.json) · [E1-A Chrome](e1a-evidence/browser-results.json) · [Fake 装配](../../../scripts/lib/p09-b05-r1-fixture.mjs) |
| E2E-12 · 取消及重试 | 复用 C02-03 对 queued/running 取消、Worker 确认、权限/revision、unknown 和 retry 503 的证据。安全拒绝是当前重试范围。 [C02-03 EX-06](c02-03-canvas-workflow-execution.md) |
| E2E-11 · 真实 AI | 独立 D2 与实际调用授权，排除出本次开发关闭。 |

## 剩余阻断与下一步

1. **确认 C03 的 v2 入口。** 建议使用隔离夹具预置的 v2 Definition，正式 UI 操作从绑定及执行开始。历史计划写有正式 UI 创建 v2 的断言，而当前 Studio 完整 v2 编辑已列为 Backlog。若仍要求用户在 Server UI 自行创建可执行 v2，现有工作台空 Definition 入口无法满足，需要产品确认独立创作范围。无需为本轮补证实施 Studio 或新增节点。 [旧计划](c03-end-to-end-production-validation-plan.md) · [现有入口](../../../src/server-mode/ServerModeWorkspace.tsx#L255)
2. **只补一次同 Run Chrome 串联。** 复用 C02-03、G03 和 E1-A 的浏览器夹具与操作。从真实 Canvas 绑定及启动，打开该 Run 的 Output，操作 Text Promotion，回读固定版本，再从 E1-A 选该版本下载。记录 Execution/Output/Receipt/Version/Export ID 与字节摘要，中途刷新确认仍可恢复。预置只用于准备已批准的 v2 输入。专项通过后申请 C03-ENG 开发关闭。现有代码和分段测试未显示需要新增 Review、导出后端或模型能力。 [Canvas 入口](../../../src/app/service-access/execution-port.ts) · [Promotion 工作台](../../../src/server-mode/ServerModeWorkspace.tsx#L312) · [E1-A 选择与下载](../../../src/server-mode/TextExportPanel.tsx#L44)

| 依赖 | 旧规划 | 当前有效口径 |
| --- | --- | --- |
| Review / Approved / Review ID | E2E-05 和 E2E-06 要求事后审核后交付 | **Superseded**。E1-A 正常固定版本导出可直接验证。E1-B / Review **Deferred**。 |
| D1 / GD-02 / C02-04 | 等待 D1 与资产化交接 | D1、C02-04A/B 开发已关闭。复用普通 Output Commit 和事后 Promotion，图内 save-asset 独立待批准。 |
| E1 / C03 | 历史完整 E 包作为 ENG 前置 | E1-A **Accepted / Closed**，提供当前已批准的 Text 文件交付。保留其实际下载与权限断言。 |
| 发布 / D2 | 混在工程验收或沿旧审批链 | C02-04B 生产 **Blocked**，P0-02 **Open**。D2、真实 AI 和生产部署独立。 |

本轮复核原始测试脚本、机器结果与实际入口。已有证据未重跑，未修改业务代码、冻结契约或历史测试记录。
