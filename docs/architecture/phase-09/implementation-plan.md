# P09-B 至 P09-F｜实施计划

## 2026-11-17｜Image Promotion 开发与发布门禁

[P0-02D 隔离工程验收](p0-02d-l2-acceptance/02-evidence-reuse-matrix.md) **Completed**。Image Promotion 本地开发与功能联调 **Allowed**，P0-03 可复用现有 Workflow Output／Output Card → Promotion → AssetVersion 路径。使用本地 Linux 环境与现有隔离 Worker；真实付费模型调用沿用独立授权。

L2 正式生产发布 **Pending Deployment**。P09-F 涉及 Image Promotion 时，须完成[正式部署核对](p0-02d-l2-acceptance/08-production-deployment-checklist.md)并取得正式发布授权后才可开放生产流量。此前各节的 Image Promotion 发布 **Blocked** 和 P0-02B 历史条件按对应时间点保留；当前准入适用 [L2 发布门禁](image-promotion-v1-mvp-production-release-gate.md)。

[2026-11-15｜PR #5 后集成验证](post-pr5-integration.md)记录本地提交、隔离验证及仍生效的发布门禁。

## 2026-11-14｜现行实施优先级

- P0-02A **Passed**。本地专项验证了 Worker 故障日志关联、数据与状态完整性、重启回读及应用侧重放防重。真实账单对照 **Not Verified**。
- C02-04B、D1、C03、D2、E1-A、G03 已有开发关闭结论继续适用。D3 正常 Server 真实 Provider 已通过；D4 继续按交互方案推进。E1-B / Review **Deferred**，媒体导出和图内 save-asset 各按既有范围和审批。
- P0-02B **Deferred**，不作为个人开发前置。P09-F 非生产准备可推进，生产图片 Promotion 仍 **Blocked**，待正式安全验收与发布批准。 [L1 验收和升级](p0-02-l1-personal-acceptance.md)

下方 2026-11-13 的顺序和状态为历史。

> **2026-11-13 复审：** D2 首个真实 Text 开发范围 **Accepted / Closed**，真实 Provider 已验证。正常 Server 创作入口仍开放，生产发布 **Blocked**。现行范围和依赖见 [D2 最终验收](d2-final-development-acceptance.md)及[阶段收口](phase-09-closeout-review.md)。下方冲突的旧状态及旧事后审核门槛为历史，事后 Approved 前置已 Superseded。

## 2026-11-13｜现行开发依赖与生产门禁

产品批准 C02-04B **Development Acceptance：Accepted / Closed**，**Production Release Gate：Blocked**。C02-04A 已关闭，因此 C02-04 的开发前置条件已满足。以下只解除由 C02-04B 或 P0-02 带来的开发阻断；既有技术依赖、范围批准及生产发布权限仍分别判定。旧顺序及当时的状态保留在后文；遇到冲突以本节和[现行验收矩阵](acceptance-matrix.md)为准。

| 工作项 | 当前状态与依赖 |
| --- | --- |
| D1 Run Output Persistence | **Development Accepted / Closed**。兼容 Reader 与历史数据保留，旧二进制回退归发布验收。图内 save-asset 独立待语义批准。 [范围与证据](d1-final-development-review.md) |
| G03 全局架构验收 | **Accepted / Closed**。产品已确认审查结论，发现项单独跟踪。见 [G03 审查报告及后续任务](g03-architecture-review.md)。 |
| E1-A / E1-B | E1-A **Accepted / Closed**；E1-B、事后 Review 与高级导出仍 **Deferred**。解除 C02-04B 开发前置，不改变延期范围或补发开发授权。 |
| C03 Fake 工程闭环 / D2 | **C03 与 D2 首个真实 Text 开发均 Accepted / Closed**。正常 Server 真实创作入口及发布另行验收。 [D2 最终验收](d2-final-development-acceptance.md) |
| P09-F / 生产部署 | 非生产就绪审查可推进。涉及 PNG/JPEG Promotion 的生产启用或依赖该能力的部署仍 **Blocked**，须关闭 P0-02 及其他适用安全门禁并获发布批准。 |

### 下一项：Codex 执行入口

G03 已按下列入口完成审查并获产品确认。首批修复及剩余依赖见 [收尾记录](g03-closeout.md)。

> 在 FORGE AI 工作区开始 Phase 09 G03 全局架构审查，仅做非生产审查。先读本节、Phase 09 状态总表和验收矩阵，基于现有代码与证据核对 Canvas / Workflow / Asset 职责边界、Run Output → AssetVersion → Receipt / Provenance 的交接、权限与幂等，并标明 D1 仍未验收的范围。输出可追溯的发现、待补项及关闭建议，单列 P0-02 生产门禁。不重跑 OOM、不部署、不改业务代码、不自动关闭 D1 或 G03。完成审查后停下等待产品确认。

旧 B1 及验收状态如下，仅供追溯。

## 2026-11-13 产品批准媒体 GET 请求级授权

**当前准入为 B1 Approved for Development。** 请求级授权和对象完整性已通过真实 D1 专项。C02-04B 为 In Progress / Blocked for Final Acceptance，P0-02 仍是集成验收 P0 / Not Verified，业务接线等待产品下一步指令。

B1 以 D1 媒体 GET 的请求级授权顺序及对象篡改证据作为本次准入复审输入。准入通过后仍须按产品指令启动接线。P0-02 保留在真实集成环境验证，Promotion 写事务的授权要求保持原口径。

批准来源为产品负责人本轮指令《P09-C02-04B B1 门禁修订与最终缺口补证》。原条款、历史结论及证据保留在下文。见 [契约修订与最终门禁复审](c02-04b-b1-final-gate-2026-11-13.md)。


## 2026-11-13 C02-04B 实施顺序更新

产品负责人批准将 P0-02 从 B1 开发准入调整为 C02-04B 集成验收 P0。P0-01 Pass，沿用实机证据。当前 B1 仍待原媒体消费者准入证据，Promotion 尚未开始。顺序为补齐准入证据、B1 准入复审、按另行指令开展接线、在真实主 API 环境验证 P0-02，再申请 C02-04B 最终验收。C02-04B 保持 Blocked，D1 未关闭，E1-A Accepted / Closed，G03 Planned。详见 [B1 复审](c02-04b-b1-admission-review-2026-11-13.md)。


## 2026-11-13｜E1-A 产品验收 Accepted / Closed（当前）

产品负责人已正式确认 **E1-A Text Export：Accepted / Closed**，产品验收日期 **2026-11-13（Asia/Shanghai）**。关闭范围仅为已显式资产化的固定 Text AssetVersion → original UTF-8 .txt；无 Review/Approved 门禁，保留权限、字节/hash、Simulation、幂等和恢复，不扩大功能范围。

引用既有证据：17 个业务子场景、测试运行器 18/18、Chrome 8/8，Typecheck/变更文件 ESLint/生产 Build 已通过；Chrome 实际下载 67 字节、原文及 SHA-256 一致。[专项记录](e1a-evidence/special-tests.log)、[浏览器结果](e1a-evidence/browser-results.json)、[既有校验记录](e1a-evidence/checks.json)。**本轮未重跑测试或校验构建，未改写任何既有测试证据；这些结果均为此前验收依据。** 既有机器记录中的 Ready for Product Acceptance 是技术交付时快照，产品关闭以本节为准。

本次是产品验收关闭，**不代表代码已提交、推送或合并**。下方“等待产品验收/未 Closed”等内容保留为历史，已被本次产品确认替代。

| 阶段 / 能力 | 当前状态 |
| --- | --- |
| C02-04A | Closed |
| C02-04B | Blocked |
| D1 | 非媒体通过，整包未关闭 |
| E1-A | Accepted / Closed |
| E1-B | Deferred |
| Review | Deferred |
| G03 | Planned |

本轮仅形成 [C02-04B Media Worker 最小环境准备与验收方案](c02-04-workflow-results-asset-integration-plan.md#2026-11-13c02-04b-media-worker-最小环境准备方案待确认)。方案未批准开发/部署、未实施或验收；无新 Linux 合格环境证据，不运行 Mac Docker Desktop/cgroup/VM 实验，不处理媒体、不接 Workflow、不解除 B/D1 门禁。保留全部既有未提交修改，无提交/推送/合并；完成后停止，等待产品确认。

---

## 2026-11-13｜E1-A Text Export 已开发，等待产品验收（当前）

产品已明确授权 E1-A 非媒体 Text Export 独立开发，并批准仅针对 **C02-04A 已显式资产化 Text AssetVersion** 的有限依赖例外：不等待 C02-04B 媒体资产化或 D1 媒体安全资格。此前本文件/其他规划中的 Pending Approval、不能启动、未实施均为历史状态，由本节覆盖；冻结契约未修改，E1-A 仍为能力包内范围标签，不新增正式阶段编号。

**本地实施与专项技术验收完成 / Ready for Product Acceptance；尚未由产品验收或关闭。** 最小闭环为 Workflow committed Text → C02-04A Promotion → 指定 AssetVersion → 固定 Export → 真实 UTF-8 .txt。Review 已延期，不要求 Review/Approved/Review ID。C02-04B 仍 Blocked；D1 整包未关闭；G03 仍 Planned；E1-B/C03/D2 未启动。

实现复用现有 ServerModeService.prepareExport、PostgreSQL Export Repository、Receipt 与状态历史；新增窄 Text PG 读取适配和 generate/download 接线。UI 在现有 ServerModeWorkspace 中加入 TextExportPanel，选择已有资产及固定版本，生成、看状态、下载，保留 Simulation/失败提示、键盘和窄屏能力。未改 Runtime/Promotion、角色策略、冻结领域类型、Review、媒体 fail-closed 或数据库迁移。

- `POST /api/v1/projects/:projectId/exports`：沿既有 original + sources，明确 assetVersionId，新增同项目/命令键事务锁，既有固定快照与 Receipt 同事务保存；同键并发仅一记录，异内容 409。
- `POST .../exports/:exportId/generate`：Session/CSRF/export.create + 当前成员锁；按 Export 行锁串行，核对原 Promotion Receipt、固定版本、Material 关联及来源，读取 payload.content、验证 UTF-8/size/SHA-256/Simulation，事务提交 generating/ready 历史与文件元数据；ready 重试返回同一文件身份。
- `GET .../exports/:exportId/download`：Session、当前 export.download/asset.read 与项目父子资源授权；重读并锁住 Version/Asset/Material/来源记录，重新校验字节、未删除状态和 ready 元数据，直接返回 text/plain; charset=utf-8 附件及 Content-Length/X-Forge-SHA256/Simulation/Asset-Version/Output-Id/Promotion-Id。无 storage_key、签名地址、对象复制或 Provider 调用。

**最小状态兼容理由：** Text 的权威文件本来就在 PG payload，不制造第二份对象文件。ready 表示固定来源字节已校验且可复现交付，不表示用户已成功收下文件；download 每次校验并返回相同字节。生成失败事务回滚（prepared 保持 prepared，不误标成功），页面显示错误后可安全重试；下载失败不写 AssetVersion，也不损坏 ready 记录。既有 ZIP/媒体 prepare 历史不删除，但本轮 generate/download 仅接受可核验 C02-04A Text，其他范围不开放。

验证：专项 **17 个子场景通过**（Node test runner 18/18 含父级容器，0 失败/跳过/取消）；真实 Chrome **8/8**，实际落盘 `叙事文本.txt` 67 字节，SHA-256 `df4f13b0d3db40c28e8bdbff557e5c84dbadb3fab58be3d95d19d51969b800f1`，与原 Material 完全一致。Typecheck、变更业务文件 ESLint、生产 Build 均通过。仅本范围专项；没有运行全量测试。完整映射见 [验收矩阵](acceptance-matrix.md#e1-a-实施后专项验收2026-11-13)，实现边界见 [集成说明](asset-integration.md#e1-a-已实施的数据流与边界2026-11-13)。

修改业务/入口：`server/src/modules/server-mode/text-export.ts`、`server/src/api/{business-router,router}.ts`、`src/api/client.ts`、`src/server-mode/{ServerModeWorkspace,TextExportPanel}.tsx`、`src/server-mode/server-mode.css`；专项脚本 `scripts/lib/p09-e1a-fixture.mjs`、`scripts/p09-e1a-text-export.test.mjs`、`scripts/p09-e1a-browser.mjs`；package.json 只增加专项运行命令。另更新本轮四份规划及 [小型合成测试证据](e1a-evidence/browser-results.json)，不包含 Session、凭据或真实用户数据。

专项命令：`npm run test:p09-e1a`、`npm run test:browser:p09-e1a`。本轮未提交/推送/合并，保留既有未提交修改；完成后停止，等待产品负责人验收，不进入 E1-B 或其他阶段。

Notion 同步结果：已成功更新既有 [FORGE AI 产品路线图](https://app.notion.com/p/411ac9046c55812aa3c6cdbab9339cdb)，同步本轮授权与有限依赖例外、实施/API/状态兼容、17 项专项业务场景及 Chrome 8 项结果；状态为 Ready for Product Acceptance，旧待批排查标为历史。未新建页面、未标记产品验收或 Closed。

---

## 2026-11-13｜E1 Review 延期与 Text Export 范围修订（当前）

本轮产品决策已确认：Review 资产事后审核延期，待多角色权限体系再定义审核角色与操作；个人创作、保存资产、普通下载和导出不要求 Approved。此前 PC-05 / 第五项决策中“事后审核、正式导出仅 Approved”及 E1 必须实现 Review 的要求已被本次决策替代（Superseded）；下方原文保留为历史。执行中必要确认、权限审批、安全机制及 Review 历史实现/数据全部保留。

**E1-A / E1-B 仅为能力包 E1 的候选范围标签，不新增 P09-E1 等正式阶段号。** 既有 E1 名称 Review & Export Integration、顶层 P09-E 名称作为历史映射保留；当前候选最小目标为 **Workflow Output → 已显式资产化 Text AssetVersion → Export → UTF-8 .txt 下载**。E1-A 尚未开发、未验收、未获启动授权；具体范围和定向代码排查见 [E1 计划及影响矩阵](asset-integration.md#e1-text-export-范围与审核依赖排查2026-11-13)。

- E1-A：一个指定 Text 版本的 original UTF-8 原文，服务端固定引用，读取 Material payload.content，校验字节大小/SHA-256、Session/项目/资源权限并保留 Simulation；补最小 Server Mode 导出/下载入口。无需 Review、ApprovalAction、Approved 或 Review ID；已有快照 reviews 字段兼容保留，可为空，不扩展冻结类型。
- E1-B（Deferred）：多角色资产审核、审核权限配置、流程与记录管理增强、正式交付审批、媒体及高级导出。E1-A 不含媒体、ZIP/批量、游戏工程、复杂交付审批或真实付费模型调用。
- 现有 Export 仅 prepared 快照；generate/download 尚未实现。不得把“无 Approved 门禁”当成 Text Export 已可用，也不得把原文导出误接到必须有 storage_key 的媒体路径。

**阶段依赖例外：Pending Approval。** 原批准顺序 C02-04 整体 → E1 仍有效；建议只允许已关闭 C02-04A + 已通过 D1 非媒体适用项支撑 E1-A，不等待 C02-04B / D1 媒体资格；B 仍 Blocked、D1 整包未关闭。G03 仍 Planned；已知要求是 C02-04 整体完成后触发，未找到明确的“G03 通过才准 E1”独立条款，不自行宣布豁免或新增该门禁。若现行冻结批准文本将其绑定，须仅为本非媒体切片另行确认。Review 不再是 E1-A 产品前置，但冻结契约/原整包依赖不能由此自动改写；C03/F 的完整验收范围不在本轮变更。

本轮只修改现有非冻结规划，未运行测试、Typecheck、Lint 或 Build；专项待执行清单见 [Acceptance Matrix](acceptance-matrix.md#e1-a-专项验收计划2026-11-13)。未改业务代码、冻结契约、迁移或历史证据，未启动 E1-A/B/G03，未提交/推送/合并。完成后停止，等待产品确认最小依赖例外与独立开发授权。

Notion 同步结果：已更新既有 [FORGE AI 产品路线图](https://app.notion.com/p/411ac9046c55812aa3c6cdbab9339cdb)，新增本轮排查/范围/待批依赖/专项验收记录，并将旧 E1 Review/Approved 评估标题及第 5 项决策标记 Superseded；远端写入均成功，未新建页面，未将 E1-A 标为已开发或已验收。

---

## 2026-11-13｜C02-04A 产品关闭与 B0/B1 范围确认（当前）

产品已确认 **C02-04A Accepted / Closed**；四项补证和 79 项历史定向结果沿 [A 验收记录](c02-04a-l2-acceptance.md)，不重测或重议 A 契约。C02-04B **Blocked**，D1 非媒体通过、整包未关闭；G03 **Planned**，E1/C03/D2 未启动。

[C02-04B 最小准备方案](c02-04-workflow-results-asset-integration-plan.md#2026-11-13c02-04b-最小准备范围当前待产品确认) 为 **Draft / Pending Product Confirmation**：B0 只准备共同输入/返回及内部类型、Slot/Material 到 Version 的纯映射、无字节 JSON fixture 与专项用例清单；未接路由、未接数据库/Storage/decoder、未启动功能开发。建议下一轮产品确认后仅启动 B0。

B1 包含真实媒体 GET/解码/存储与 Promotion 接线、原子 pin/来源/Receipt 和真实安全/恢复/Chrome 专项；追加版本与 Runtime image/save-asset 保留原 B 待确认范围，不默认提前开发或删减。准入需目标环境既有硬隔离及配额、限定 PNG/JPEG 完整校验/资源故障/撤权/恢复直接证据、产品确认依赖门禁及独立 B1 授权；资格与实施后验收分开，不以未开发的 Promotion 测试反向阻塞准备。

本轮只有文档变更，不运行测试/Typecheck/Lint/Build，不重复 Docker/cgroup/VM 排障，不修改冻结契约，不提交/推送/合并。以下此前 A Blocked/未实施及全量双轮要求按历史语境保留，不覆盖本节状态与本次范围。

---

## 2026-11-13｜C02-04A 开发门禁最终准备（最新）

产品已原则认可 A/B 分范围、叙事 Text 文件首版、Simulation 继承、失败/取消 Run 已提交节点主动另存及 D1 失败策略收敛。具体接口/契约和非媒体依赖例外尚待正式批准，**D1 Acceptance Blocked、C02-04 Blocked、媒体 fail-closed 与当前阶段顺序保持**。

本轮获准工作已限定为必要测试、同版双轮回归与非冻结文档；[最终报告](c02-04a-development-gate-final-report.md) 记录结果。新增测试暴露固定资产输入 mock=true 未继承到 Text Operation/Batch/Slot，DP-06 为明确必要阻断；本轮不修改业务代码。下一步先另获最小 D1 来源修复授权→同版重新补证/双轮→正式确认 TR-01～05/GD-02 差异及 A 进入门禁→仅在授权后实施 Text Promotion。B 等媒体资格；C02-04 整体范围退出后再申请 E1→C03 Fake→D2。不得由本次测试或文档自行启动后续阶段。

恢复实现全部保留；只有权威证明未提交、无可信已提交结果且不可恢复才允许明确失败。unknown/完整可恢复候选/已提交历史不因免费重生成改变；新任务和计费留 D2/V1.1。具体计划及 AS 退出断言沿 [TR 合同摘要](c02-04a-development-gate-final-report.md)，无需新恢复框架或迁移。

## 2026-11-13｜失败策略落实与分范围门禁建议（待批）

产品已确认失败成本原则；技术契约与门禁修订未批准。**D1 Implementation Complete / Acceptance Blocked；C02-04 Approved / Blocked by D1 + GD-02；媒体 fail-closed。** 当前生效顺序和阶段编号不变，E1/C03/D2 不启动。

- 保留 Output Commit 原子性、已提交 Batch/候选与固定身份、未知核对、引用/授权/媒体硬隔离、历史/来源及计费/重试幂等。保留已完成恢复代码；只建议缩减“所有窗口最终恢复成功”的额外验收组合。确定未提交且不可恢复方可失败；免费重生成是未来关联原任务的新任务，非自动重 execute。
- [待审 DP-01～08 对照](acceptance-matrix.md)逐项登记保留/调整/延期、已有/缺少证据和 A/B 影响；部署/长压/灾备后移不含媒体启用前的最小安全资格。现有 43/43 及修复候选不能代替同版两轮。
- [分范围技术评审](c02-04-scope-gate-review.md)建议有条件拆分：A 首版仅显式选择的 Text→UTF-8 txt 叙事资产，JSON/Boolean 仅读取；B 保持 PNG/JPEG/image/save-asset，等待媒体资格。A/B 仅为待批范围标签，不新增正式编号，不自动改 Ready。
- 待批最短路径：批准 TR-01～05 与非媒体门禁例外 → 补 D1 非媒体适用证据及两轮、产品确认 → 仅开发/验收 A；媒体资格和 D1 整包验收后另行授权 B → C02-04 整体验收 → E1 → C03 Fake → D2。若不批准 Text 资产价值或范围例外，沿用 D1 整包 → 原 C02-04，不额外开发 A。
- 本轮只做文档与测试设计；[GD-02/ADR 差异清单](c02-04-scope-gate-review.md)不直接修改冻结原文。Promotion、Text Material 持久准备、业务路由/迁移均未实施；免费任务预算与账本仍归 D2/V1.1，不增加新的恢复框架。

以下既有实施历史和原批准范围保留；本节新增的是待审意见，不覆盖有效门禁。

## 2026-11-12｜当前状态：C02-03 已关闭，D1 / GD-02 设计待审

产品本轮明确确认 C02-03 **Approved / Closed**；已只读核对 Notion 最新关闭记录（页面最后编辑时间 2026-11-12T11:35:57.133Z，verification: unverified），与用户指令一致。关闭依据沿用原实施报告/历史测试证据，本轮没有重新执行功能验收；以下较早的“等待产品确认 / In Progress / Ready”记录保留为历史，不再表示当前状态。Notion 仍由 ChatGPT 维护，本轮未写远端。

D1 技术设计已完成定向修订，状态为 **Draft / Pending Product Approval**：[D1 模型、代码审计、API 与 DP-01～08](d1-run-output-persistence-design.md)；[GD-02 时序、状态机、失败恢复及契约差异](gd-02-output-commit-contract-draft.md)。D1 是能力包，不新增正式编号。既有成功 Attempt JSON 已持久化；媒体值/稳定输出身份/提交恢复尚未实现，不能把本轮设计记作功能通过。

当前：C02-04 **Approved / Blocked by D1 + GD-02**；C03 **Approved / Blocked by C02-04 + E1**。顺序保持 C02-03 → D1（含 GD-02 审查）→ C02-04 → E1 → C03 Fake 工程验收 → D2 → 独立真实 AI 生产验收。P09-F 为 Production Readiness & Operational Assurance，退出细则仍待定；Studio/同步/草稿未覆盖项仍在 Backlog。

本轮仅申请 OD-01～06 技术审查：类型化成功/版本门槛、输出与快照扩展、首版媒体/配额、已知暂存恢复的 fencing、Fake 来源兼容、清理保留策略。没有修改 Approved ADR/Graph Contract、业务代码或历史证据。GD-02 尚未批准；D1 未实施，DP 全部 Planned / Not Run，C02-04 不解除阻断。

## 历史记录｜2026-11-12 C02-03 实测结果（当时等待产品验收确认）

EX-01～09 的实际实现/证据映射见 [实施报告](c02-03-canvas-workflow-execution.md)。C02-03 Chrome 23/23；既有 C02-02 Chrome 23/23，G01、C02-00 原浏览器脚本退出 0。连续两轮全回归每轮 **921 次测试执行：921 通过、0 失败、0 跳过、0 取消**；每轮 Typecheck/Lint/Build/diff 检查均通过。[机器结果](c02-03-evidence/regression-results.json) 与失败候选记录独立保留，未更改旧阶段 849 或其他历史计数。

本阶段仅申请 Server Fake 工程执行接入与 Local v2 显式门禁验收。生产 Workflow Executor 未启用；Run/Node Retry 不具备安全 lineage，继续禁用；GD-02、D1 与资产/审核/真实 AI 仍按既定依赖推进。本地保持 **Approved / In Progress，等待产品确认**。本轮不写 Notion、不自行关闭、不进入后续能力。


## 历史记录｜2026-11-12 C02-03 实施与验收记录索引

Canvas 固定 v2 Revision 的预检、同键启动、正式 Run/NodeRun 状态投影、取消、刷新与历史恢复已实施。Local 明确不支持执行；生产 Registry 仍无启用的 Workflow Executor，Fake 仅隔离测试装配。Run Retry / Node Retry 保持安全禁用。实际接口、EX-01～09 证据、Chrome 和连续两轮回归详见 [C02-03 实施与验收报告](c02-03-canvas-workflow-execution.md)。本地状态保持 **Approved / In Progress，等待产品验收确认**，不自动关闭或进入 D1。

## 历史记录｜2026-11-12 Approved 治理及 C02-03 开发授权

已读取 Notion 路线图最新“治理收敛｜新增决策批准”节（last edited：2026-11-12T10:59:16.111Z）。D1 为 C02-04 前置能力包/门禁，不新增正式阶段；C03 负责 Fake 工程业务闭环；P09-F 当前规划名为 **Production Readiness & Operational Assurance**，负责生产就绪及部署/监控/故障恢复/隔离/安全/容量/备份/回滚保障，详细退出标准待定；D2 负责真实 AI Workflow Executor，真实链路另行验收。Studio v2 编辑、实时通知、跨页刷新和草稿冲突协调的未覆盖部分进入 Backlog。

GD-02 为 C02-04 的技术设计门禁，具体 Output Commit→可选 AssetVersion Commit→下游读取时序尚未批准，不阻断 C02-03 Fake JSON。批准依赖仍为 C02-03 → D1（含 GD-02 审查）→ C02-04 → E1 → C03 Fake → D2 → 独立真实 AI 验收，无循环；F 不重复业务验收。原五项 Superseded 和关闭历史保留，不新增 D/E 正式编号。

本轮明确授权 C02-03 实施，状态 **Approved / In Progress**；C02-04/C03 保持既有 Blocked。下文上轮 Draft/待确认/本轮仅规划等记录为历史；已批准的上述职责方向以本节为准，具体技术契约和 F 退出标准仍未批准。不修改 Approved ADR/Graph Contract，不实施后续能力，不自行宣布 Closed。

## 历史记录｜2026-11-12 治理收敛草案（已由顶部批准更新）

已重新读取 Notion 最新正式治理节，现有编号、六项批准决定、状态与依赖继续有效。[治理收敛记录](governance-convergence.md) 登记新增差异、D1 最小门禁、C03/F 边界、真实 AI 验收归属及未覆盖需求。GD-01～05 是治理记录 ID，不是阶段号；新增建议为 Draft / Pending Approval，不能当作 Approved 实施范围。P09-F 现有 Integration 名称保留，Production Readiness & Release Validation 为待批准建议名；C02-03 仍为 Approved / Ready，本轮不开发。

## 2026-11-12｜阶段编号治理（当前唯一映射）

以下映射由本轮产品前置指令批准。阶段编号与能力包标识分开；旧文档中的编号必须结合当时名称解读，不将旧范围当作当前 Approved 范围。

| 编号 | 当前唯一正式范围 | 当前状态 |
| --- | --- | --- |
| P09-C01 | Canvas Workflow Binding | Closed |
| P09-C02-00 | C01 Canvas Browser Smoke | Closed |
| P09-C02-01 | Definition v2 Controlled Write | Closed |
| P09-C02-G02 | Binding Revision Upgrade | Closed |
| P09-C02-02 | Canvas Visual Connections | Closed |
| P09-C02-03 | Canvas Workflow Execution | Approved / Closed |
| P09-C02-04 | Workflow Results & Asset Integration | Approved / Blocked by D1 + GD-02 |
| P09-C03 | End-to-End Production Validation | Approved / Blocked by C02-04 + E1 |

G02 / P09-G02 在既有报告中是 C02-G02 的历史别称，不是新增阶段；G01 为独立已验收安全投影补充，不与上表编号复用。

| 历史编号与旧范围 | 治理状态 | 功能需求去向 / 当前覆盖 |
| --- | --- | --- |
| 旧 C02-03：跨 Canvas / Workflow Studio 一致性 | Superseded | 固定 Binding、Definition 唯一来源与 G02 已覆盖；Studio/多页面完整同步仍开放，见下表 |
| 旧 C02-04：C02 回归验收 | Superseded | 已完成阶段保留原回归证据；后续各阶段执行既定专项、Chrome 与两轮完整回归，不作为新的资产集成范围 |
| 旧 C03：Execution Interaction | Superseded | 现行 C02-03 计划接入运行、状态、历史、取消和安全重试门禁；不按旧 C03 名称提前做完整交付 |
| 旧 C04：Result Projection | Superseded | 结果摘要属于 C02-03；持久化输出属于能力包 D1；版本/画布结果引用属于 C02-04；未完成部分继续开放 |
| 旧 C05：Canvas / Workflow Studio 同步 | Superseded | 唯一 Definition/Revision 的读写边界已有；完整 Studio v2 编辑/实时同步未完成，不因编号替代而豁免 |

上述旧名称来自本轮产品编号治理指令；本地此前仅有 C02～C05/Studio 同步等零散历史引用，未找到这五个旧阶段的完整独立规格，不伪称它们曾以这些名称在本地获批。历史报告与名称原文保留，本表明确取代旧编号的当前效力。

### 旧需求逐项覆盖登记

| 需求 | 当前证据 / 状态 | 后续责任边界 |
| --- | --- | --- |
| 同 Definition 在多个 Canvas 保有独立布局 | C01 Binding、C02-02/G02 已验证；Accepted | 保持回归 |
| Canvas 与 Studio 不保存第二份参数/Edge | 现有 Service/Repository 共享 Definition；v2 Studio 只读保留；已覆盖存储边界 | 保持合同；不等同完整编辑一致性 |
| 同组固定 revision、显式升级、其他 Canvas 不自动切版本 | G02、C02-02 已覆盖；Accepted | 保持回归 |
| Studio 读取 v2 与三类边 | WorkflowServiceWorkspace/useFormalWorkflow 已提供只读 v2 列表/边；部分覆盖 | 完整 v2 编辑未完成，后续独立排期 |
| Canvas / Studio 跨页刷新读取正式 revision | 已有显式 refresh 与 Service 读取；部分覆盖 | 无实时双向同步完成声明 |
| 多标签实时通知、并发草稿合并与 Studio 未保存编辑协调 | 未找到完整实现/验收；Open | 保留开放需求，不纳入本轮 C02-03，不创建新正式编号 |
| 执行入口、scope、Run/Node 状态、历史和刷新恢复 | C02-03 产品验收 Approved / Closed，原证据保留 | 当前 C02-03 已关闭，保持回归 |
| 取消、命令幂等恢复、安全重试能力边界 | 已复用 B 取消与同键命令恢复；Run/Node retry 安全门禁保持 | 当前 C02-03，不实现新 retry 引擎 |
| 成功输出摘要/错误/节点映射 | 已接入正式 nodes API 的安全 JSON/错误与固定版本投影 | 当前 C02-03，不生成资产 |
| 正式输出素材持久化、checksum 与恢复 | 尚未完成通用 Workflow 输出闭环；Open | 能力包 D1 |
| 结果→AssetVersion、来源与固定 Canvas 引用 | 独立 Asset/Canvas primitives 已有，Workflow 集成未完成；Open | 当前 C02-04，Blocked by D1 |
| 结果预览、历史版本与多次写入去重 | 资产服务部分已有，Workflow 交接待实现；Open | C02-04 |
| 审核、Approved 版本导出、真实模型产出 | Server 链路未完成；Open | 能力包 E1 / D2；C03 按依赖验证 |

旧规格未在本地展开的额外细项保持“未核对”，不能推断完成或取消。以上登记以当前可确认功能为最小覆盖清单，Notion 原规划的逐条比对仍由 ChatGPT 维护。

### 能力包与依赖检查

核对 P09-D/E 当前本地编号：已有顶层 **P09-D AI Asset Production**、**P09-E Review & Export**、**P09-F Production Readiness & Operational Assurance**（历史 Integration / Integration & Validation；详细退出标准待定）；未发现既有 P09-D1/P09-D2/P09-E1 正式阶段定义。本轮 **D1 = Run Output Persistence**、**E1 = Review & Export Integration**、**D2 = Real AI Workflow Executor** 仅为批准的能力包标识，不创建 P09-D1/P09-E1/P09-D2 正式编号，也不改 D/E 原有历史记录。

当前唯一依赖顺序：**C02-03 → D1（能力包）→ C02-04 → E1（能力包）→ C03 Fake 工程验收 → D2（能力包）→ 真实 AI 生产验收**。原“D 依赖全部 C”的概括门槛由此细化，不能再反向依赖 C03；无循环。P09-F 保留最终跨阶段发布与运行保障职责。C03-ENG/C03-AI 仅为证据维度，亦不是新增正式阶段。

编号治理结论：本地当前编号一一对应；旧五个范围均为 Superseded；验收历史保留；C02-03 为 Approved / Closed（产品确认），C02-04 保持 D1 + GD-02 阻断、C03 保持 C02-04 + E1 阻断；旧 C04/C05 未覆盖功能继续登记。未修改 Approved ADR/Graph Contract。本地已与本轮产品映射及成功读取的 Notion 最新治理节一致；未写入 Notion。


### P09-F 与 C03：重叠与待确认边界

| 能力 / 验收 | C03 当前批准范围 | P09-F 既有范围与差异 |
| --- | --- | --- |
| 端到端功能 | Canvas→Run→持久化输出→AssetVersion→事后审核→Approved 正式导出；Fake 与真实 AI 分开 | 既有 B–E 全链路集成包含同一路径，存在重叠；保留 F，不视为已由 C03 完成 |
| 隔离、恢复与一致性 | 验证上述生产路径的权限、固定版本、刷新、失败和安全重试 | 全项目跨模块、多标签、Local/Server 回归也覆盖这些能力；可引用同版本、同环境有效证据，缺口单独补齐，不重复宣称两次实现 |
| 性能、运行与发布 | 记录本链路限制，不设生产 SLA 或替代大图 UI 性能验收 | 原 F 含负载/性能、运行指标、回滚和候选发布；准确退出条件与责任边界仍待产品确认 |
| 真实 AI 最终验收 | D2 后独立记录真实模型、来源/用量与完整交付证据，不能用 Fake 关闭 | 是否作为 F 的正式关闭门槛、独立验收如何归档仍待确认；本轮不替产品裁决 |

当前依赖为单向能力链；F 是保留的顶层整合范围，不是 C02-03 或 D1 的前置。不将“F 保留”解释为已批准新的关闭条件，也不将 D1/E1 完成等同整个 D/E 完成。

### Notion 来源核对与仓库引用检查

2026-11-12 通过已连接 Notion 的 fetch 成功读取用户指定[产品版本路线图](https://app.notion.com/p/411ac9046c55812aa3c6cdbab9339cdb)。页面 last edited 为 2026-11-12T10:43:23.492Z；核对依据为页尾“六项决策正式批准”和“阶段编号治理”两节。页面 verification 为 unverified，响应未报告 truncated/unknown_block_count；已实际收到上述完整治理表与决策文字。早期“P09 未启动”等内容属页面保留历史，不能覆盖页尾裁决。此前连接失败已被本次成功读取取代；未写入远端。

语义核对：8 项编号/状态、5 项历史 Superseded、3 个能力包、7 个有序实施环节及六项决定一致。文字归一化：远端 Approved / Closed 简写为本轮指定 Closed；Ready for Development 简写为 Approved / Ready；G02 的 Binding Revision Upgrade Guard 按本轮表写为 Binding Revision Upgrade；C03 名称中的 Fake/真实 AI 说明保留在验收边界，不另建编号。远端仍有未独立审计代码的说明，本轮不改变其证据等级。

仓库已全文搜索 P09-C01～C05、P09-D/E/F 及中文/英文范围名称，覆盖规划、架构、历史报告、机器结果和脚本引用。其余架构中的 C/F、D/E 为顶层归属或提案，不是同号新 Approved 定义；C01/G01、G02 及 C02 测试套件标签是历史证据，保留原名。C02-01 报告中“C02-03/04 视觉编辑和实时 Studio 同步”按本节 Superseded 映射解读，不能作为当前范围。历史决策日期及测试结果未修改；未找到的旧细项仍待规划，不凭名称推断完成。

## 2026-11-12｜产品批准与实施基线

产品负责人已正式批准六项决定，取代下文对应的待批准建议：

1. 顺序：C02-03 → D1 → C02-04 → E1 → C03 Fake 工程验收 → D2 → 真实 AI 生产验收。
2. C02-03 以 Server v2 Runtime 为执行验收主体；Local 仅能力门禁，不新增 Runtime。
3. 只开放既有 Runtime 能证明幂等安全的重试；当前 Run/Node retry 未具备保障，保持禁用。响应丢失使用同键命令恢复。
4. D1 负责 Run Output 持久化；C02-04 负责 AssetVersion 创建与来源关联。本轮不实施二者、不创建正式版本；后续输出提交与下游版本时序须核对 Approved 契约，必要差异另提最小 ADR。
5. 采用事后审核，正式导出仅允许 Approved 资产版本；未审核结果可预览/临时下载，与正式导出隔离并继续受权限约束。业务实现属于 E1，本轮不改 Review/Export。
6. Fake 工程闭环与真实 AI 生产闭环分别验收；规划批准不授予付费调用权限。

以下提案正文保留为规划演进记录；与本节冲突的待批准建议以本节为准。Approved ADR / Graph Contract 原文保持。

历史快照说明：下文标注“历史”的提案段落保留首次提案记录；当前编号、状态与依赖以本文件顶部的编号治理和产品批准节为准。

### 历史顶层计划快照（Superseded：仅旧依赖与当前拆分冲突部分）

以下保留初版范围、依赖和措辞；不是第二套当前 Approved 定义。尤其 D 的“B/C accepted”不再表示等待全部 C；当前执行依赖以顶部顺序为准。F 原范围保留，边界待确认。

本计划依赖 P09-A 契约验收。未验收前不开功能分支，不迁移数据。P09-B 和 P09-C 可在合同批准后并行，但只共享一个 Workflow Definition/Runtime contract 与 `WorkflowService`，不各造一套执行器。

| 阶段 | 依赖 | 主要代码范围 | 契约/测试 | 交付与退出标准 | 风险 |
|---|---|---|---|---|---|
| **P09-B Server Workflow Runtime** | P09-A approved；明确 Graph v1/v2 兼容、Run scope、Permission matrix、worker operational topology | `server/src/modules/workflow-runtime` 或已有 service/runtime 边界、`ServerModeService`, business router, PG repositories/append-only migration only if needed；复用 Task/Workflow services, Agent TokenBox adapter, job lease/Invocation/Asset services | API/service/PG integration；idempotency/concurrency/fault-injection；无付费调用用 fake Provider | create/status/control/branch commands、DAG validator、snapshot、durable scheduled execution、NodeRun logs；Local/Server contract parity | 再建一套 runtime；PG/IDB 语义偏离；multi-process worker 未决；外部模型副作用无法安全重放 |
| **P09-C Visual Canvas** | Graph composition contract；与 B 共用 Definition v2 adapter | `CanvasWorkspace`, mapper, Canvas Facade/Service/Repository、Workflow facade；Graph adapter and edge overlay; node panels | Canvas browser regression, canvas/workflow contract, persistence/mode toggle, a11y/keyboard/narrow viewport/perf | Free/Workflow toggle、typed ports/edges、params、bindings、保存/恢复、execution status projection；不触发真实 run | 当前 CanvasObject View/domain 差异；渲染层重做；user data migration；Canvas save 与 Definition save 顺序冲突 |
| **P09-D AI Asset Production** | B/C accepted; server provider/tool registry and asset storage routes | existing Agent/Provider/Storage/Asset Services; narrow Workflow Node executor mapping; no client model keys | service/provider doubles, material checksum/asset lineage/immutability, auth and replay tests; one explicitly authorized real minimal call may be scheduled separately | Text/Image Node capability real where configured; usage + Invocation + Material + AssetVersion refs trace; mock/planned badges accurate | cost/uncertain retries; output object/DB saga; user assets retention/permission |
| **P09-E Review & Export** | D lineage; decide review policy and binary export format | existing ReviewService/Repository/API + ExportService/PG repository/Object Storage; approval node adapter | permission, atomic recoverability, file checksum/upload/download, historical version, duplicate decisions | review approve/reject/request changes; version-pinned export package/download; durable logs and recovery | review can diverge from Workflow state; Export snapshot path unimplemented on server; object storage failures |
| **P09-F Integration & Validation** | B–E feature acceptance | all layers tests/scripts, CI/browser test surfaces, metrics and operational docs | acceptance matrix full; project isolation; failure injection; load/perf and multi-tab; local/server behavior; final typecheck/lint/test/build | release candidate with observed evidence and rollback notes; no unsupported claims | UI mocks hide server gaps; real Provider variability; load tests not representative; migration rollback |

## 阶段拆分原则

- B runtime/contract owns persisted node state and execution API. C renderer consumes its commands/state and must not invent Client-only execution state.
- Both can use mock executor in branch and contract tests; no real TokenBox traffic until P09-D and explicit spend approval.
- Each user data schema change needs additive migration, prior data backup, forward verification, rollback/retention, and old reader compatibility. Do not reset Local IndexedDB, migrate user data silently, or turn on cross-mode sync.
- Before adding third-party graph library, P09-C time-boxes SVG overlay/custom renderer vs XYFlow spike. Record bundle size, existing object-mapper adapter effort, keyboard/a11y, canvas gesture conflict, renderer perf, virtualization and maintenance.

## R1 修订基线

以下 R1 合同取代初稿中的单 Workflow 视图、未确定的绑定、queued 新枚举和“把运行范围放入 Definition”建议：

- [绑定与 Definition v2](graph-contract.md)：多 Workflow/多 Canvas，固定 revision；Data 隐含依赖；v1 只读适配。
- [执行状态与恢复](execution-design.md)：专属 TaskRun、终态重试新 Run、同一 worker/queue 扩展、不可变 executionPlan。
- [API 与角色权限](server-api-gap.md)：保留 Admin 非 Editor 的现有策略；项目作用域、幂等与字段投影。
- [隐私、资产与保留](asset-integration.md)：不可变固定版本、引用保护、敏感信息分级。

P09-B 顺序：批准五份 ADR → 双版本 reader/validator 与 fixtures → executionPlan/queue 追加迁移方案复核 → start/scope/idempotency API → deterministic tool scheduler → checkpoint/fencing/恢复 → 权限/脱敏与 PG 集成验收。P09-C 可在 reader/Binding 合同冻结后并行；真实 Provider、Review/Export 完整闭环按 D/E 阶段。

新增验收：多画布布局独立；多 Definition 同画布；删除/复制/升级 binding 生命周期；v1 原始 hash 不变；未知 Registry 只读保留；Data 环与 Reference 环区别；终态 retry 创建新 IDs；三种 Provider 发送阶段故障；过期 lease 拒绝旧 worker 提交；Owner/Admin/Editor/Viewer 正反权限；跨项目 cursor/版本/收据拒绝；敏感字段不进入响应；引用素材阻止清理。以上是待实施测试，无运行通过声明。

五份 ADR 均于 2026-11-11 Approved。B01 实际完成范围与验证结果见 b01-implementation.md；其它验收项仍待相应阶段实施。保留天数、部署配额数值待产品/运维确认，不自行设定。


## P09-B02/B03 状态校正

B02 的 PG persistence/queue primitive 见 [b02-implementation.md](b02-implementation.md)。B03 已增加执行创建/查询/取消/重试拒绝 API，见 [b03-implementation.md](b03-implementation.md)。B 阶段整体仍未完成：没有 Scheduler、Node Executor、状态推进或 Provider 副作用；生产 Registry capability gate 保持关闭。下一阶段仍须先明确并实现安全 scheduler/executor 合同。

## P09-B04 实施状态（2026-11-11）

Scheduler、版本精确绑定 Executor Contract、共享 Worker pump、并发节点状态持久化和 Fake E2E 已实现。生产 Registry 未启用 executor，Condition 禁止。非 Agent TaskRun 对 planSnapshot 的强制依赖仍是后续技术债。


## P09-B05-R1 实施状态（2026-11-12）

真实 HTTP API → 独立 Workflow Worker → Fake Executor → PostgreSQL → HTTP Query 已实现并通过专项。新增独立测试启动器，复用现有 Router/Session/WorkflowExecutionApi/Scheduler 与生产轮询模块；未创建第二套 Runtime。仅补齐显式测试依赖注入和 Owner/Editor 成功节点输出查询，没有新增依赖、migration 或前端改动。

验收命令、场景和全量回归详见 [b05-r1-http-e2e.md](b05-r1-http-e2e.md)。R1 通过不等于整个 B05 完成，生产 Registry 仍全部关闭。技术上可在本轮验收确认后进入 B05-R2；当前停止，未执行 R2/R3/R4，未自动提交或合并。


## P09-B05-R2 实施状态（2026-11-12）

独立 OS Worker 竞争、自然 Lease 过期接管、Fencing、C1–C8 和取消/并行恢复完成专项实测。复用 R1 进程启动器，新增仅测试 IPC Barrier、持久化 Fake 调用证据和 `test:p09-b05-r2` 命令；没有重写或修改生产 Scheduler/恢复状态机，没有新增生产 migration、依赖或 UI 改动。

成功检查点续跑，未决 dispatch 进入既有 outcome_unknown 安全阻断。详细矩阵、PID/Claim/Lease/Token 与回归见 [b05-r2-multi-worker-recovery.md](b05-r2-multi-worker-recovery.md)。R2 故障专项独立于普通全量 suite 执行；不能仅凭 `npm test` 成功宣称运行过 R2。

R2 不关闭整个 B05，R3/R4 尚未执行；本轮完成后停止并等待验收，不自动开始 R3，不提交或合并。

R2 最终回归：R1 两轮均 21/21，R2 最终版本两轮均 24/24，单元两轮均 410/410，PostgreSQL 两轮均 226/226；各轮失败/跳过均 0。Typecheck、Lint、Build 与 diff check 通过。R2 无阻断项，具备验收后进入 R3 的技术条件；当前停止，未执行 R3/R4。

## P09-B05-R3 实施状态（2026-11-12）

新增独立故障专项及本轮专有容器/网络代理；复用原 API、Scheduler、Repository 和 Migration Runner。完成 PG-01–06、S3-01–04、M-01–07 的实测。发现的连接/探针恢复缺陷已作最小修复；派生查询字段不改领域状态机。新增迁移 020 保护 Execution 对 Snapshot 的引用，保留现有 cascade，不改历史 migration。

最终回归与诊断详见 [b05-r3-infrastructure-recovery.md](b05-r3-infrastructure-recovery.md)。故障专项不纳入普通测试 glob。R4 未启动；本轮完成后停止等待验收，不提交或合并。


R3 最终结论：专项两轮均 29/29，R1 两轮均 21/21、R2 均 24/24、全量单元均 410/410、PostgreSQL 均 226/226；各轮失败/跳过均 0。Typecheck/Lint/Build/diff check 通过，专用资源清理完成。R3 无阻断项，具备验收后进入 R4 的技术前置条件；当前停止等待验收，R4 未执行，B05 整体未关闭。

## 2026-11-12｜B05-R4 最终性能与集成增量

详见 [R4 最终验收报告](b05-r4-final-acceptance.md)。L1–L6 按 1/10/50/100 串行与 50/100 Diamond、1/2/4 Worker 各完成三轮；60 秒受控持续负载两轮均清空队列，最终 R4 专项两轮通过。B01–B05 的已列测试范围均有证据；真实 AI 节点、Provider exactly-once、生产 HA 和正式 SLA 仍未验证。

R4 不启动 P09-C，不把本机性能基线当作生产容量或 SLA。P09-B 具备作为 P09-C 稳定开发底座的技术条件，正式关闭等待验收确认。


## P09-C01 前置修复 G01（2026-11-12）

先完成 Workflow Definition Read Projection Guard，再恢复 C01。实施范围为服务端响应投影、同类快照旁路、Server 工作区的只读/写入兼容与角色缓存隔离；未调整 Scheduler、Registry、Queue 或数据库合同。当前等待 G01 验收，C01 Binding 仍未实施。执行结果见 [G01 报告](c01-g01-definition-read-projection.md)。


## C02-00/01 当前进度（2026-11-12）

Server v2 受控写入及部分 Canvas Chrome 路径已实现；Local v2 与完整两轮回归尚未完成，不满足阶段验收。实际证据与未覆盖范围见 [实施记录](c02-01-definition-v2-write.md)。不得进入 C02-02。


## C02-00/01 完成记录（2026-11-12）

已完成 Binding smoke 与 Definition v2 受控写入；Local/Server、Chrome、全量单元、PostgreSQL、R1～R4 两轮结果及遗留范围见 [C02-01 实施记录](c02-01-definition-v2-write.md)。可进入阶段验收；C02-02 尚未实施。


## G02 验收记录（2026-11-12）

G02 Local/Server 领域服务与 Server API 测试及两轮完整回归已通过。交付证据见 [G02 实施记录](c02-g02-binding-revision-upgrade.md)。C02-02 交互 UI 不在本项范围内，后续单独验收。


## P09-C02-02｜实施完成（2026-11-12）

已交付共享 SVG 连线组件、Local/Server 窄适配器、可恢复连接协调器、Definition PATCH 持久化幂等、Local 全局连接历史及布局 Binding 保护、Server 可视化文本画布。复用现有 G02 Preview/Commit，未引入新版本机制或画布框架。

同时修复真实 Web Locks 下 Local bind/unbind 的重入问题。创作写入复用 Graph 校验，仅将未连接必填输入保留为不可执行草稿；运行校验维持严格要求。

Chrome 23 项实际交互通过，既有 G01 与 C02-00 浏览器回归通过；连续两轮完整回归全部通过。结果、操作流程、限制和证据见 [C02-02 验收报告](c02-02-canvas-visual-connections.md)。本轮停留于 C02-02 交付，未启动 C02-03/04 或 C03，未自动提交/推送/合并。

## P09-C 当前计划索引（2026-11-12）

当前状态以顶部治理表为准；六项范围决定已批准，本轮无新的功能测试。按产品确认，P09-A、P09-B、C01、G01、C02-01、G02、C02-02、C02-03 为已验收基线；上文历史“等待验收/未实施”描述保留为当时记录，不推翻本次基线。下列编号首次补齐范围，不将早期未定义编号视为已批准技术契约。

| 阶段与建议正式名称 | 状态 | 建议范围 | 关键依赖 / 退出标准 |
| --- | --- | --- | --- |
| [P09-C02-03 Canvas Workflow Execution](c02-03-canvas-workflow-execution-plan.md) | Approved / Closed | Canvas 选择固定绑定、scope、运行命令、状态/错误/历史/刷新恢复、取消与重试能力门禁；复用 B Runtime | C02-02、规划批准；EX-01～09、Chrome 与两轮回归。Server v2 Fake 工程链路；Local v2 能力门禁按已批准 PC-02 执行 |
| [P09-C02-04 Workflow Results & Asset Integration](c02-04-workflow-results-asset-integration-plan.md) | Approved / Blocked by D1 + GD-02 | 正式输出→既有 Material/AssetVersion→Canvas 固定引用/预览/来源；Review/Export 交接 | C02-03、D 输出持久化能力与 PC-04；AS-01～09、Chrome 与两轮回归。完整审核/二进制导出由 E 提供 |
| [P09-C03 End-to-End Production Validation](c03-end-to-end-production-validation-plan.md) | Approved / Blocked by C02-04 + E1 | 工程链路与真实 AI 生产链路分别验证；缺功能回到所属阶段 | C02-03/04 + E 才能完整工程验收；真实 AI 另需 D Executor/明确调用授权。E2E-01～12 按维度记录，不把阻断当通过 |

### 历史依赖调整提案（Superseded，由顶部已批准顺序取代）

Server 创建 API 与 Scheduler 已支持 v2（R1 使用 v2 Fake fixture），不再规划第二个 Server v2 Adapter。Local `WorkflowService.prepareStart` 明确拒绝 v2，生产 Registry 无可执行节点，safe retry 尚未实现。Server Review 写入及 Export generate/download 仍为 501。详见各阶段基线，不以旧 B03/B04 文案推断当前能力。

原表的“D 依赖 B/C accepted”若解释为含新增 C03 的全部 C，会与 C03 依赖 D/E 形成循环。**PC-01 建议**将 D 的 C 前置门槛细化为已验收的 C01/C02-01/G02/C02-02 与 C02-03 工程接入，保留 B 已验收要求；C02-04 消费 D 输出能力，C03 在 E 后验证。此为路线图调整提案，原门槛未被静默批准或删除。

建议依赖顺序（非开发启动授权）：

1. 批准本次范围与 PC-01～PC-06；若要求 Local v2 同等运行，先审批并补齐 Local 适配。
2. C02-03：Server Fake 工程接入与明确能力边界。
3. P09-D 输出合同/持久化及 Executor 适配所需部分：用测试替身验证，不要求付费模型调用；Provider 真正能力仍属于 D。
4. C02-04：正式结果资产化、画布关联与固定版本交接。
5. P09-E：Review 写入/决策、二进制 Export/下载与业务政策；不由 C02-04/C03 重复建设。
6. C03-ENG：全链路工程验收；D 真实 Executor 与单次费用授权就绪后验证 C03-AI。P09-F 保留最终发布/运行保障/跨阶段验收职责。

C02-03 不依赖 C02-04，C02-04 不等待 C03；E 可依赖已验收的 D 输出/资产血缘子能力，无需为了工程测试先支付真实模型费用。各子能力必须有独立证据，不能据此宣布整个 D 已完成。

### 历史首次规划交付边界（保留原记录）

本轮新增三份计划，更新本文件、[验收矩阵](acceptance-matrix.md) 和 [风险/待决策](risks-and-decisions.md)。不修改业务代码、Approved ADR / Graph Contract，不运行真实模型、不迁移数据、不提交推送、不操作 Notion。规划完成后等待批准；开发、Chrome 与两轮完整业务回归均是后续实施义务，本轮只执行文档一致性与 `git diff --check`。

## 历史记录｜本轮文档同步检查（2026-11-12）

- 仓库全文引用扫描：规划/架构/报告/JSON 证据与脚本共 28 个文件、264 处命中；扫描排除 .git、node_modules、dist、锁文件与二进制/图像。历史引用按名称和日期解读，未改写历史报告或测试标签。
- 当前治理表：8 个正式编号各一个范围；5 项旧编号均 Superseded；D1/D2/E1 仅能力包。批准顺序包含 7 个环节、6 条单向依赖，无循环。
- 六份文档的 110 个本地链接（含锚点）有效；三份计划的 42 个必要章节和 30 项 EX/AS/E2E 矩阵行保留；六项批准决定均保留。
- `git diff --check` 通过；因 phase-09 目录当前未跟踪，另对六份文件执行显式行尾空白检查，通过。与本轮起始文件哈希对照仅这六份规划文档变化，无新增文件；业务代码、Approved ADR/Graph Contract、历史验收证据及全部其他未提交内容未变。
- Notion 已成功读取并逐项核对最新治理节；仅存在已记录的名称/状态简写差异，无已发现的实质范围或依赖差异。本轮不运行业务测试、Chrome 或模型，不申请开发验收；文档交付后停止等待确认。

## D1 与验收责任的治理建议索引

D1 建议作为 P09-D 能力包及 C02-04 前置门禁，不新建独立正式阶段；最小交付、DP 检查及失败风险见 [D1 业务定义](governance-convergence.md#d1run-output-persistence-的业务含义)。保留批准链 C02-03 → D1 → C02-04 → E1 → C03 Fake 工程验收 → D2 → 真实 AI 生产验收，无反向依赖。

本轮特别登记输出/版本提交时序 GD-02：必须先解决媒体节点何时成功及下游版本引用问题，不能将职责分离解释为允许终态后补写历史输出。该问题不扩大 C02-03 Fake JSON 范围。C03/F 的业务验收与发布验收分工、F 改名、Fake 工程关闭措辞及真实 AI 发布门禁均为待批准草案，当前主表保持不变。

## D1 / GD-02 本轮交付与进入门槛

D1 的代码事实、输出槽位/操作日志、媒体存储/校验、权限、拟议 API 见 [技术设计](d1-run-output-persistence-design.md)。GD-02 的普通输出/显式保存节点成功时序、同事务首选及分事务备选、未知结果保护和失败矩阵见 [时序草案](gd-02-output-commit-contract-draft.md)。两者已完成本轮定向修订，状态仍为 Draft / Pending Product Approval。当前只完成审查材料，不将 D1 标记为实施完成；C02-04 需合同获批、D1 实施与 DP-01～08 实证后才可申请 Ready。

### 批准后的最小实施切片（本轮不实施）

| 顺序 | 切片 | 完成条件 / 依赖 |
| --- | --- | --- |
| D1-1 | 追加 operation/batch/slot/receipt/引用根结构与复合唯一/FK；兼容 Reader 先上线 | 不改 SQL019；legacy JSON 回读向量、旧 Writer 明确拒绝新合同 |
| D1-2 | manifest freeze、JSON/Text/Boolean 原子 Output Commit | operation→batch→output 身份与摘要幂等；Attempt inline 正文仍权威 |
| D1-3 | PNG/JPEG 受限解码、稳定对象、配额预留/确认/释放 | 项目/Run 配额数值已批准并配置；媒体 gate 默认关闭 |
| D1-4 | running→unknown 前恢复分流、recovery owner CAS、双 Worker/取消竞争、运维阻断 | 原 Attempt token + 当前 job lease 联合校验；无终态复活/自动 execute |
| D1-5 | committed output Reader/下载/Data resolver、availability 与 cleanup 引用根 | 新旧 Reader 兼容；7 天只作用无引用 staging/orphan |
| C02-04-1 | tx-bound AssetPromotionService、Simulation 来源、semantic receipt、固定 Version 输出发布 | 优先同 PG 事务；不由 D1 创建 Version |
| C02-04-2 | 仅当同事务不可行时实现 durable Promotion Operation | `prepared→version_committed→output_published` 故障注入与运维查询 |

D1 可实施范围仅为 D1-1～D1-5：复用现有 Runtime/Worker、PostgreSQL、Storage、Journal 和权限；不创建 AssetVersion、不实现 promotion UI/Canvas 结果对象、Review/Export、真实 Provider、第二调度器或通用清理平台。C02-04-1/2 是后续资产能力计划，必须在 D1 门禁通过后另获开发授权。

### P09 D4-R2 · Game Director 核心创作链路

Server Mode 已接入首页发送、项目内持久对话、Canvas 右栏、无强制计划确认的执行及真实 Token 展示。兼容旧 TaskRun 和恢复记录。迁移、作用域、执行授权及最低安全边界见 [D4-R2 交付记录](d4-r2-director.md)。归档、D4-03、D4-04 与积分不计入本次技术验收。
