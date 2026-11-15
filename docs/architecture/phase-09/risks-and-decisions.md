# P09｜风险与待确认决策

## 2026-11-14｜产品决策：L1 Personal

决策来源为《Phase 09｜P0-02 可靠性验收标准调整》。个人与 1–5 人内部测试采用 P0-02A 必验、P0-02B **Deferred**。共享 Vultr 可承载隔离测试，保留 decoder 与 API 进程隔离、cgroup 限制、数据事务和版本不可变。高风险处理遇资源不足应停止，人工恢复须先核对旧任务和待对账用量。

P0-02A **Passed**。本地专项补齐数据与状态对照、应用侧派发与写入防重和 HTTP 错误至 Worker taskId 的日志关联。供应商账单对照 **Not Verified**，按人工流程处理。历史共享主机资源中止和短窗口采样不足留在 P0-02B，生产图片发布 **Blocked**。Private Beta 准备及 Production 复验要求见 [可靠性升级计划](p0-02-l1-personal-acceptance.md#p0-02b-与可靠性升级)。下方为历史决策。

> **2026-11-13 复审：** D2 首个真实 Text 开发范围 **Accepted / Closed**，真实 Provider 已验证。正常 Server 创作入口仍开放，生产发布 **Blocked**。现行范围和依赖见 [D2 最终验收](d2-final-development-acceptance.md)及[阶段收口](phase-09-closeout-review.md)。下方冲突的旧状态及旧事后审核门槛为历史，事后 Approved 前置已 Superseded。

> **C03 复审（2026-11-13）：** C03-ENG 以固定版本 Text 非审核导出为当前交付范围。E1-B / Review **Deferred**，事后审核、Approved 和 Review ID 作为交付前置均 **Superseded**。Text API/PG 闭环通过，C03 保持开放，待确认 v2 入口并补同 Run Chrome 串联。 见 [C03 最终开发验收复审](c03-final-development-review.md)。下文相关旧门禁保留为历史。

## 2026-11-13｜产品批准：开发验收与生产安全分离

批准来源：产品负责人指令《FORGE AI｜Phase 09 验收规则宽松化与 C02-04B 阶段解锁》。此前 P0-02 先列入 B1 开发准入，后移至 C02-04B 集成验收；当时完整 decoder OOM 验证仍阻断最终验收。现将完整验证移到生产安全门禁。真实业务集成已足以支持开发关闭，重复极端故障验证成本高，且共享宿主机曾触发安全停止；生产侧仍需补齐实际故障至恢复的证据。

C02-04B 开发 **Accepted / Closed**，生产 **Blocked**。Worker Crash **Pass**、decoder OOM Isolation **Partially Verified**、End-to-End Recovery **Not Verified**，P0-02 Production Safety Gate **Open**。内核与 cgroup 证据支持部分隔离结论；25 次 HTTP 200 都在实际 OOM 之前，资格夹具也没有可关联的正式 Promotion 请求。缺口、保护中止和原失败记录保留，见[Phase 09 状态总表](acceptance-status-2026-11-13.md)。

768 MiB、PSI 和单次探测失败不再是开发验收的自动否决条件；实际故障注入的准入与安全停止条件继续执行。只有生产发布准备且具备安全测试条件并获执行授权时才复验，调整阈值须按实测资源数据另行评估、批准。不可放宽约束见[现行验收矩阵](acceptance-matrix.md)。D1 不随 B 关闭，G03 仅解除开工阻断；后续任务按[当前实施计划](implementation-plan.md)保留各自业务依赖和发布门禁。

以下条款保留各自批准时的规则和状态，用于追溯。

## 2026-11-13 产品批准媒体 GET 请求级授权

**当前准入为 B1 Approved for Development。** 请求级授权和对象完整性已通过真实 D1 专项。C02-04B 为 In Progress / Blocked for Final Acceptance，P0-02 仍是集成验收 P0 / Not Verified，业务接线等待产品下一步指令。

原要求在媒体 GET 进行中撤权后禁止返回成功。此次改为请求级授权，已有授权的单次请求可在撤权提交后完成。由此产生的授权后交付窗口限于已授权的各个请求，依然受现有字节、解码和请求限制。新请求继续独立检查。业务 Promotion 的最终授权及 P0-02 集成健康风险不由本决策关闭。

批准来源为产品负责人本轮指令《P09-C02-04B B1 门禁修订与最终缺口补证》。原条款、历史结论及证据保留在下文。见 [契约修订与最终门禁复审](c02-04b-b1-final-gate-2026-11-13.md)。


## 2026-11-13 产品批准 P0-02 调整至集成验收

批准来源为产品负责人本轮指令《P09-C02-04B B1 门禁阶段调整与开发准入》。原阶段 B1 开发准入 P0，调整后由 C02-04B 集成验收负责，仍为 P0、Not Verified。独立 Vultr Worker 环境缺少可确认的 FORGE AI Server API，故把触发点设为正式接线完成且有真实集成 API 实例。故障时 API HTTP 可达性及延迟风险尚未验证，容器和进程采样仅作旁证。原要求与实测记录保留。P0-01 Pass。批准仅涉及 P0-02 的责任阶段，其他准入门禁继续适用。见 [B1 复审与接线方案](c02-04b-b1-admission-review-2026-11-13.md)。


> **OD-03 修订（2026-11-13，产品负责人批准）**：仅 C02-04B 独立 PNG/JPEG Worker。监管接受并开始执行启动请求时，以单调时钟固定绝对截止。启动、读取、结构/CRC、完整像素与元数据检查共用 30 秒。到期禁止成功并立即整组终止。清理同时受终止后 2 秒和请求起算 32 秒上限约束，仅用于回收与确认。超窗锁定执行名额和隔离环境，记录安全事件，人工处理。超时、取消、异常退出均不可成功。实际越界样本判失败。下文旧数值保留为历史或独立 Worker 范围外的 D1 约束。


## E1-A 独立开发与有限依赖例外已批准｜2026-11-13

产品本轮明确授权 E1-A Text Export 独立开发，并批准仅针对 **C02-04A 已显式资产化 Text AssetVersion** 的非媒体例外：无需等待 C02-04B 媒体资产化或 D1 媒体安全资格。此前 Pending Approval/不可启动的结论已成为历史；不改冻结契约，不自动扩大到其他资产或高级导出。

当前：E1-A 本地实施与专项技术验证完成，**Ready for Product Acceptance**，尚未产品验收/Closed；Review 已延期；C02-04B 仍 Blocked；D1 整包未关闭；G03 仍 Planned；E1-B/C03/D2 未启动。多角色审核、正式交付审批与媒体/高级导出仍 Deferred，执行中必要审批保留。

| 决策 / 风险 | 本轮落实与边界 |
| --- | --- |
| 固定版本及来源 | 复用现有 Export sourceSnapshot/Receipt；读原 Promotion 收据、Material 关联及引用，跟踪原 Workflow/Output/版本；不跟随 currentVersion、不新建 Version |
| 无对象文件如何兼容 ready | PG payload 是唯一权威原文；generate 验证并事务保存 generating/ready 与文件元数据，download 每次核验后直接交付。ready 表示可交付而非已收货；无对象复制/签名地址/新服务 |
| 重复/并发/响应丢失 | 创建用原 Receipt + 同键事务锁；生成用 Export 行锁和原 ready/file 身份；失败回滚未完成状态，网络丢响应用相同命令/Export ID 找回；不新建通用事务框架 |
| 撤权及内容损坏 | 每次请求核对当前 Session/角色/项目/资源；下载读事务共享锁保护选定字节与来源。权限撤销后新请求拒绝，不发行可绕过权限的长期 URL；已开始且完成授权的请求不追溯撤回已交付字节。内容/size/hash/mock 矛盾拒绝，不误报生成成功 |
| Review 与冻结字段 | 无 Review/Approved/Review ID 前置；保留已有 reviews 兼容字段及历史实现/数据，不新增审核 API、角色或状态迁移 |
| 旧 prepare 与新交付边界 | 原 prepare 的 ZIP/其他格式历史行为保留；本轮真实 generate/download 仅核验 C02-04A Text，不因此开放 ZIP、媒体或普通未 Promotion 版本 |
| 验收证据限制 | 17 专项业务子场景 + Chrome 8 项通过，Typecheck/变更文件 ESLint/Build 通过；不代表全仓审计、媒体资格、G03、生产部署或产品阶段关闭 |

未发现本范围未解决 P0/P1。[专项与真实落盘证据](acceptance-matrix.md#e1-a-实施后专项验收2026-11-13)覆盖原十项要求；测试早期夹具字段/CAS 竞争问题已修复并保留候选日志，未修改 Runtime 审批或取消机制。所有改动限定本切片，既有未提交修改保留；无迁移/依赖增加，无提交/推送/合并。完成后停止，等待产品验收，不自动进入后续阶段。

---

## E1-A 审核延期及最小依赖例外｜2026-11-13

**已确认产品决策：** Review 资产审核延期，未来随多角色权限体系定义；普通创作、保存、下载和导出不要求 Approved。历史 PC-05/第 5 项事后审核与 Approved 正式导出要求已被新决策替代（Superseded），原文/实现/数据保留。执行中安全确认、权限审批和安全机制不受影响。

**当前基线：** C02-04A Accepted / Closed；C02-04B Blocked；D1 非媒体通过、整包未关闭；G03 Planned；E1/C03/D2 未启动。下方旧 A Blocked、来源待修等内容是历史快照，不覆盖最新已验收状态；不改历史证据。E1-A（Text Export）/E1-B（延期审核及高级导出）仅候选能力包分组，没有新增正式阶段编号。

| 依赖 / 风险 | 定向核对依据 | 当前处理 / 最小例外 |
| --- | --- | --- |
| C02-04B 阻断原 E1 顺序 | `implementation-plan.md` 原批准 C02-04 整体 → E1；`c02-04-scope-gate-review.md` 第 4/6 节原整体退出规则；A 关闭不代表整体关闭 | **Pending Approval**：仅 E1-A 接已验收 A 的固定 Text，不等待 B；B 仍 Blocked，不改原文/原整包退出 |
| D1 媒体安全资格 / 整包未关闭 | `c02-04-workflow-results-asset-integration-plan.md` 顶部 B0/B1 基线与 `c02-04a-l2-acceptance.md` 产品关闭注记 | **Pending Approval**：E1-A 仅复用非媒体适用验收，不等待 PNG/JPEG 硬隔离/完整解码；媒体仍 fail-closed、D1 整包不关闭 |
| G03 全局架构验收 | `implementation-plan.md` / `acceptance-matrix.md` 最新基线及 Notion 最新记录：Planned，C02-04 整体后触发 | 未找到明确“G03 通过才准 E1”的独立冻结条款，不能伪称已豁免或自行新增阻断。最小申请只允许非媒体 E1-A 前置推进；若批准文本确有绑定须另获该切片例外。G03 不启动/不关闭 |
| 原 Review 阶段与 Approved 门禁 | 本次产品决策、原 PC-05；现有 Server create/decision 未开放，旧 Review Service 绑定活动 Run/输入快照 | Review 作为 E1-A 产品前置已 **Superseded**，后置到 E1-B；冻结技术条款和整包门禁不自动改变。禁止为导出硬接旧 Review 或把终态 Run 回退到审核态 |
| Text Material 无 storage_key | `server/src/modules/workflow-runtime/promotion.ts:28–30` 原文在 payload.content；Server generate/download 当前 501 | E1-A 后续读原 payload，UTF-8 校验 size/SHA-256；不启动媒体/对象解码基础设施。当前只是功能缺口，无审核 P0 |
| Review 快照与冻结字段 | `src/infrastructure/repository/domain.ts:38`、Server prepareExport 的 reviews 集合 | 保留字段/历史，可为空，不需要 Review ID/Approved，不迁移或重构；后续实施中若遇冻结冲突先报最小差异 |
| 角色及来源权限 | `server/src/modules/authorization/policy.ts:13–20`；R1-05 与已资产化 Text 的权限边界 | 无 Approved 不等于无权限。复用四角色现状/当前项目授权；不扩大 Prompt 可见性，Simulation 原文与来源分开表达 |

**结论：不能直接启动 E1-A。** 技术上未发现审核状态阻断 Text 主链路，现有缺口是服务端文本文件生成/下载及最小入口；产品方向已确认，但原 C02-04 整包顺序与非媒体例外仍需明确批准，另需独立开发授权。本轮不修改冻结 ADR/Graph/GD-02/R1/SQL、不新增迁移、不改变 C03/F 整包验收，不启动媒体/G03/Export 开发，不提交/推送/合并。

[定向影响清单及 E1-A/B 范围](asset-integration.md#e1-text-export-范围与审核依赖排查2026-11-13)；[未来专项验收（全部 Not Run）](acceptance-matrix.md#e1-a-专项验收计划2026-11-13)。本轮无业务代码变更，未运行任何测试/Typecheck/Lint/Build。

---

## 2026-11-13｜A 门禁必要补证风险更新（最新）

产品原则方向已确认，具体技术合同/阶段门禁待批；本轮最终结论 **Blocked**，见 [验收报告](c02-04a-development-gate-final-report.md)。新增必要阻断：固定 AssetVersion `material.mock=true` 输入经 server-tool 生成 Text，Operation/Batch/Slot 实为 simulation=false。此为 D1 来源继承缺口，既有 local-mock/data-edge 通过不能覆盖它；本轮保留失败测试，不修业务，不覆写 committed 历史。

最小后续动作是另行授权 D1 来源修复并重跑同版两轮；受影响候选保留、禁止按真实 AI 消费，历史处置须明确，不能批量洗写为正确。A 的 Material/Version 继承仍属未来 AS，不以 generic storage fixture 冒充。两轮失败/媒体跳过/R3 Not Run 如实保留，不能将“执行完成”称为“完整验收通过”。所有具体计费、自动免费任务和生产保障仍未实现。

## 2026-11-13｜失败策略落实与 C02-04 分范围评审（待批）

产品失败成本方向已确认；技术差异/范围/门禁未批准。D1 **Implementation Complete / Acceptance Blocked**，C02-04 **Blocked**，媒体 fail-closed。以下风险不表示新业务已实现；统一决策沿用 [TR-01～05](c02-04-scope-gate-review.md)，不新增正式阶段编号或恢复框架。

| 风险/缺口 | 保留控制与待审处理 | 归属/门禁影响 |
| --- | --- | --- |
| 以免费重生代替 unknown 核对或丢弃已提交候选 | 先查 operation/receipt/Attempt/交付；unknown 不强改 failed、不自动付费重调；已提交 Batch/版本/候选、固定来源历史均保留。仅确定未提交且不可恢复可失败，暂时恢复受阻继续 gate | D1 DP-03/04/07；GD-02 差异未批，不改 Runtime/SQL019 |
| A 被误认为已有资产能力或绕过媒体门禁 | Text inline 尚无 Material；A 建议首版只做有叙事用途的 Text 文件。JSON/Boolean 仅读，不能假装游戏资产。A/B 只是范围标签；A 不解锁 B 或 C02-04 整体 | TR-04/分范围依赖须产品批准，未批沿原整包门禁 |
| 直接复用 saveGenerated 导致随机 key 重复、mock 洗白、I/O 持锁与来源错误 | 用既有 journal/orphan/receipt 固定意图、Material/key/digest，I/O 在事务外；Version/引用/来源/receipt 单 PG client 原子；原 saveGenerated 的 agent_run/mock:false 不能直接当 Workflow promotion | TR-01/02/03；A AS-03/05/06 Planned / Not Run；无需预设新迁移 |
| key 纳入目标造成换目标逃过去重；跨 actor 收据泄露 | 待审 key 固定 project/actor/purpose/intentId，source/target/参数进 hash；同意图换参 409；跨 HTTP key 同结果，当前授权先于重放；新 actor 的独立明确操作不继承他人意图 | TR-02；旧目标入 key 建议被新候选取代，接口冻结前审定 |
| Text 文件、准备 orphan 与已提交版本被清理 | 保留 source 输出；核对 pending journal/key、metadata/Version/全部引用根；不靠 orphan marker 删。自动清理未开放；新路径的逐根/竞争证据必须补，不能复用 inline 43/43 当作证明 | DP-07 共用部分 + A AS-03/06；媒体引用/损坏链归 B，安全前置不后移 |
| 另存扩大敏感正文可见范围；Simulation 被洗为真实 | 明确用户所选内容将按 asset.read 共享，源正文仍按 Owner/Editor；不复制 Prompt/配置；内部可信来源继承 mock，公开 manual/task/storage gate 保持；无伪 Invocation/usage | TR-03、AS-04/07；若需改变既有角色权限，先提最小契约差异 |
| 失败/取消 Run 中有效输出被一刀切拒绝或自动全部保存 | 建议允许用户逐项选择 committed 且源 Node/Attempt succeeded、可读的输出；其他 unknown 分支不复活、不调度；原 Run 终态不回写，未发布源拒绝；取消/部分成功收费仍未定 | TR-05 替代原 succeeded-only 待审建议，AS-01/06/07 补正反例 |
| 媒体资格/两轮不足被文档调整伪装为通过 | B 仍须硬隔离、完整解码/预算/故障关闭、读取撤权与真实交付证据；A 若获准，也须非媒体适用 DP/两轮及来源/引用缺口闭合 | DP-01～08 状态见 [待审矩阵](acceptance-matrix.md)；旧两轮/43/43 不拼接 |
| 任意 JSON/大 JSON 被错误宣称直接支持 | 现存 JSON sniff 对最多 64 KiB header 做 JSON.parse，不证明完整大 JSON 验证；首版不资产化 JSON，不在本轮修存储或扩格式范围 | TR-04；后续明确游戏 profile/schema 再审 |
| 延期工程能力或免费任务带来平台成本 | 生产前补部署/容量/长压/备份回滚/监控；媒体最小安全启用条件不得延期。保留现有恢复减少重做成本；收费前落实预算、异常频率与补偿/账本幂等，D1 不提前建商业化后端 | 生产保障/D2/V1.1；不降低已提交数据耐久与访问要求 |

冻结文件仅登记 [差异清单](c02-04-scope-gate-review.md)：GD-02 失败判据、R1 恢复解释、image-only 范围、Promotion key/Simulation/正文共享，以及 D1 整包门禁的非媒体例外。产品/技术未批前均不生效；下方历史状态和证据不改写。

## 2026-11-13｜D1 验收阻断修复候选

当前状态：**Implementation Complete / Acceptance Blocked**。本轮完成安全修复及部分补证，不自行批准 D1。下方较早的 Pending Product Acceptance、绿色回归和 Planned / Not Run 均为历史检查点；本版本以 [修复记录](d1-fix-verification.md)、[当前机器证据](d1-evidence/regression-results.json) 为准。

当前 Worker 在 macOS；没有可验证的原生解码内存硬隔离，媒体保持关闭。Linux cgroup v2 分支已加入能力门禁，但尚未在目标部署完成峰值、OOM、监控故障与超时资格验证。DP-02 / 媒体 DP-04 仍 Blocked，两轮完整回归 Not Run；旧版本的两轮通过归档为 [修复前记录](d1-evidence/regression-before-fixes.json)，不能沿用。

C02-04、E1、D2 未启动；Approved ADR、Graph Contract、SQL019 未修改。没有提交、推送或合并。

## D1 开发进度补充

2026-11-13：最终同一指纹的两轮 16 项工程检查全部通过，记录见 [实施报告](d1-implementation.md)。未发现需要修改 Approved ADR/Graph Contract 或 SQL019 的契约冲突；保留解码 RSS 采样、物理容量、base64 传输和显式运维边界风险，不把 Fake 工程通过标为生产运维认证。D1 等待产品验收，C02-04/E1/D2 继续未启动。

后续已接入媒体暂存/解码/发布、原 Attempt token + 当前 lease 恢复、受控读取、引用根与显式七天清理，最终两轮回归执行中，详见 [D1 实施记录](d1-implementation.md)。仍需保留的运行风险：解码 RSS 采用采样监测而非内核硬限制；5 GiB 为单项目逻辑配额，不代表多项目生产容量认证；内容返回 base64 会增加传输体积；目前内部恢复/清理函数需要运维调用，无新增公开 force/replay API 或自动清理调度器。上述限制不授予 C02-04、E1 或 D2 实施权。

历史初次 inline 检查点：产品已批准类型化 Output Commit、500 MiB/Run、5 GiB/Project、七天无引用 staging/orphan 宽限、recovery_blocked 现有暂停映射和版本化 Snapshot additive 扩展；当时只落地 inline 身份/原子发布基础。后续媒体、Simulation、恢复及引用保护进度以本节上方及 [D1 实施记录](d1-implementation.md) 为准。追加迁移 021 未修改 SQL019，C02-04 继续等待产品验收。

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

## 编号与当前依赖

当前唯一阶段映射、五项历史范围的 **Superseded** 记录、旧 C04/C05 的逐项覆盖登记见 [阶段编号治理](implementation-plan.md)。C02-03 为 **Approved / Closed**（产品已确认，历史证据保留）；C02-04 为 **Approved / Blocked by D1 + GD-02**；C03 为 **Approved / Blocked by C02-04 + E1**。D1（Run Output Persistence）、E1（Review & Export Integration）、D2（Real AI Workflow Executor）仅为能力包标识，未创建正式 D/E 子阶段编号。

唯一批准顺序：C02-03 → D1 → C02-04 → E1 → C03 Fake 工程验收 → D2 → 真实 AI 生产验收。旧编号 Superseded 不代表其需求完成或取消；Studio 完整 v2 编辑、实时同步及未覆盖结果投影继续开放。本地已与 Notion 最新治理节核对，编号、依赖和六项决定一致；远端原始措辞与本轮正式表的归一化差异见 [来源核对记录](implementation-plan.md#notion-来源核对与仓库引用检查)。此前仅文档同步的状态已由本轮开发授权取代；实际进度见顶部实施记录与报告。

## 2026-11-12｜产品批准与实施基线

产品负责人已正式批准六项决定，取代下文对应的待批准建议：

1. 顺序：C02-03 → D1 → C02-04 → E1 → C03 Fake 工程验收 → D2 → 真实 AI 生产验收。
2. C02-03 以 Server v2 Runtime 为执行验收主体；Local 仅能力门禁，不新增 Runtime。
3. 只开放既有 Runtime 能证明幂等安全的重试；当前 Run/Node retry 未具备保障，保持禁用。响应丢失使用同键命令恢复。
4. D1 负责 Run Output 持久化；C02-04 负责 AssetVersion 创建与来源关联。本轮不实施二者、不创建正式版本；后续输出提交与下游版本时序须核对 Approved 契约，必要差异另提最小 ADR。
5. 采用事后审核，正式导出仅允许 Approved 资产版本；未审核结果可预览/临时下载，与正式导出隔离并继续受权限约束。业务实现属于 E1，本轮不改 Review/Export。
6. Fake 工程闭环与真实 AI 生产闭环分别验收；规划批准不授予付费调用权限。

以下提案正文保留为规划演进记录；与本节冲突的待批准建议以本节为准。Approved ADR / Graph Contract 原文保持。

PC-01～PC-06 的原建议保留为历史；本轮产品批准取代原待决策状态，当前状态和编号见顶部。五份 Approved ADR / Graph Contract 未修改。

状态：风险清单持续开放；五份 ADR 已于 2026-11-11 批准，具体实现状态见各阶段记录。

## 风险登记

| 风险 | 影响 | 缓解 |
|---|---|---|
| 混用 CanvasObject 和 Workflow node 事实 | UI 编辑丢参数/边或定义不可复用 | Definition 唯一执行图；Canvas 只保存对象布局/绑定并通过 adapter 投影 |
| 修改冻结 `WorkflowDefinition` v1 | IndexedDB/PG 旧记录不可读，历史 Run 漂移 | schemaVersion/revision v2、兼容 adapter、旧 revision 原样读取、IDB/PG contract tests、最小 ADR |
| Local 与 Server 被当作同一运行事实 | 本地 Mock 假冒云端执行、跨项目数据误读 | 固定 storageMode 与 project scope；不自动迁移/双写；Server 每个命令重新授权 |
| Agent Runtime 被视作 Workflow Runtime | 多节点并发、依赖、Approval、错误恢复缺失 | B 将已有 Service/Job/Invocation 模式适配为一个 Workflow Runtime；Agent executor 只是其中一种能力 |
| Outcome unknown 后重放 | 重复付费/产生重复资产 | 外部调用先落 Invocation；未知结果封锁自动 retry；Asset write 使用稳定 idempotency receipts |
| Object Storage / PG 非原子 | dangling version/material 或遗留 object | 复用 MaterialStorage/Upload recovery，阶段 journal、checksum、故障注入及受控补偿 |
| Canvas 的 HTML game prototype / arbitrary content | UI 原型内容被误用为安全执行脚本 | Workflow Registry 不执行 Canvas HTML/JS；content 保留数据型 Json，所有 executor 服务器白名单 |
| Graph package 与现有 pan/zoom 冲突 | 交互、bundle、迁移成本大 | 不默认加依赖；P09-C spike 以证据选 overlay/package，工作流 Renderer adapter 和 domain contract 分离 |
| 运行 snapshots 过大/包含 prompt sensitive data | PG 膨胀、日志暴露或保留超期 | 保存必要 JSON/引用和 hash；大物件仍在 Object Storage；安全日志脱敏、确定 retention 权限 |
| Server Worker 当前单进程 | 部署多实例时调度重复/容量不足 | durable queue lease/idempotency 按单进程 tested；prod horizontal deployment/metrics/backpressure 另决策 |

## 需要产品负责人确认

1. **Canvas node 与 Workflow node 的共享规则**：普通 Free Canvas object 保持独立；在 Workflow mode 新建 Workflow Node 后，以轻量 `content.workflowBinding` 可选 JSON 绑定已有 CanvasObject ID 和 Definition node ID，layout 唯一保存在 CanvasObject。接受这项可选内容约定，还是要求正式的新 binding aggregate？建议前者，但需确保不复制 node params/edges。
2. **Definition v2 是否为唯一 Graph edge 来源**：端口化边存 `WorkflowDefinition`，Canvas Graph 是布局/渲染投影；`reference` 关系仍存 Workflow Definition 供展示但不调度。建议此模型。
3. **v1 边默认关系**：建议既有 `{from,to}` 只读适配为 `dependency`，保持现在所有 parent must succeed gate；不猜测数据端口或 data mapping。
4. **运行模型**：建议所有正式 Workflow Run 都可关联一个现有 TaskRun（符合 P04.5 Task/Run source contract）；Worker job 内部 state 不成为用户领域 Run；NodeRun 是唯一逐节点领域记录。
5. **输出边界**：建议 Image generation 每个 node 输出先创建 AssetVersion 再向下游传 MaterialRef/AssetVersionRef；不要在整个 Workflow 完成前把二进制只留在内存。
6. **依赖选择**：建议暂不添加 React Flow/XYFlow/Rete.js。P09-C spike 后若选择外部 renderer，要独立批准包和 migration scope。
7. **阶段顺序**：建议先做 P09-B 最小 Server Workflow API / mock executor contract，再与 P09-C renderer 并行；P09-D/E 依次完成，最后 F 全链路验证。
8. **历史/运行快照 retention 与 Prompt privacy**：确认 Node logs 和完整 snapshot 的访问角色、保留周期；接口可做但产品政策还未定义。

## P09-B 启动条件

- 产品验收 P09-A 架构与第 1–5 条契约决定；端口 schema 与 v1 compatibility ADR 至少批准。
- 确认 Server Workflow Execution API/permissions/run command scope、local/server parity 与 worker deployment/test topology。
- 确认 migration add-only、备份、向后兼容策略，不覆盖 dirty worktree 中现有用户修改。
- CI/测试 fixture 不触发真实 Provider；真实成本流量需之后逐次明确授权。

**当前判断：技术上具备启动 P09-B 设计/实现的基础，但不具备立即无决策编码的条件。** 可直接复用 Local Workflow Service/Repository、Server Agent Job/Provider/Material/Asset primitives；需先通过上述图与执行契约决策。P09-A 到此停止。

## R1 修订基线

以下 R1 合同取代初稿中的单 Workflow 视图、未确定的绑定、queued 新枚举和“把运行范围放入 Definition”建议：

- [绑定与 Definition v2](graph-contract.md)：多 Workflow/多 Canvas，固定 revision；Data 隐含依赖；v1 只读适配。
- [执行状态与恢复](execution-design.md)：专属 TaskRun、终态重试新 Run、同一 worker/queue 扩展、不可变 executionPlan。
- [API 与角色权限](server-api-gap.md)：保留 Admin 非 Editor 的现有策略；项目作用域、幂等与字段投影。
- [隐私、资产与保留](asset-integration.md)：不可变固定版本、引用保护、敏感信息分级。

P09-B 顺序：批准五份 ADR → 双版本 reader/validator 与 fixtures → executionPlan/queue 追加迁移方案复核 → start/scope/idempotency API → deterministic tool scheduler → checkpoint/fencing/恢复 → 权限/脱敏与 PG 集成验收。P09-C 可在 reader/Binding 合同冻结后并行；真实 Provider、Review/Export 完整闭环按 D/E 阶段。

新增验收：多画布布局独立；多 Definition 同画布；删除/复制/升级 binding 生命周期；v1 原始 hash 不变；未知 Registry 只读保留；Data 环与 Reference 环区别；终态 retry 创建新 IDs；三种 Provider 发送阶段故障；过期 lease 拒绝旧 worker 提交；Owner/Admin/Editor/Viewer 正反权限；跨项目 cursor/版本/收据拒绝；敏感字段不进入响应；引用素材阻止清理。以上是待实施测试，无运行通过声明。

五份 ADR 均已于 2026-11-11 批准；B01 的实现与验证结果见 b01-implementation.md。保留天数、部署配额数值待产品/运维确认，不自行设定。


## B02 风险状态更新

- Agent 与 Workflow 共用 lease helper，Agent 表仍独立于 Workflow job 表；Agent fencing token 为 additive migration。上线前需观察现存 Agent heartbeat/fencing 回归（本地 PG suite 已运行），多进程容量与运行监控仍未验证。
- Workflow v1 writer 通过 Definition row lock 与 shared guard 防止覆盖 schema v2/未知值；服务层显式拒绝非 v1 输入。未来支持 v2 写入时必须新增有版本意识的 writer，不能移除此保护作为捷径。
- Workflow snapshot/update 与 event append-only 由数据库触发器约束。项目级删除仍沿用既有 FK cascade；因此保留/删除策略仍需产品与运维确认。
- B02 只实现 queue/recovery primitive，不能据此声称 Workflow 自动调度可用。dispatch intent 把恢复状态保守设为 unknown，以避免副作用不明时重复执行；后续 executor 必须在任何外部调用前提交此 intent。

## B03 实施状态与新增运行风险

- 执行控制 API 已实现，详见 [b03-implementation.md](b03-implementation.md)；它只持久化请求和提供安全查询/控制，不代表 Workflow Scheduler 已上线。
- 当前限流是进程内 actor+project 计数，单进程适用；多实例部署会各自计数。启用多实例前要接入共享限流设施或保持单实例边界，不能据此宣称全局限流。
- 生产 Registry 节点仍全部不可执行。B04 必须先实现真实能力和调度/检查点；现在 retry 返回能力不可用，不创建伪重试。


## B04 更新

生产节点仍由 capability gate 关闭。Worker 是单进程轮询，PG lease/fencing 支持竞争，但多实例容量与运维指标未验收。非 Agent TaskRun 强制 AgentPlan 属技术债。外部副作用未启用；dispatch 后结果不确定会暂停并阻止重放。


## B05-R1 风险状态更新（2026-11-12）

- **已关闭本轮证据缺口：** 真实 HTTP 创建/查询、独立 Worker 自动消费、Fake DAG/失败/取消、权限与生产 Registry 隔离；[R1 报告](b05-r1-http-e2e.md)提供可重复入口和数据库证据。
- **输出查询补齐：** 仅 Owner/Editor 可读当前成功 Attempt 的安全 outputs，Admin/Viewer 仍只见摘要；不改变已批准权限矩阵，不生成伪 AssetVersion，不返回内部完整 executionPlan。
- **测试隔离约束：** 新测试入口只接受 localhost:54330 的明确测试集群；每轮创建唯一数据库，需要 CREATE DATABASE 权限。只清理本轮成功创建的数据库和子进程，不停共享 PG/RustFS、不触碰开发数据、不读取生产 `.env`。缺配置/无法清理都会使专项失败而非 skipped。
- **仍开放：** API 进程内生产 Worker 的运维边界、多 Worker OS 竞争/崩溃、PG 网络恢复、迁移中断/升级矩阵、压力容量、RustFS 故障矩阵及人工 outcome_unknown 恢复。R1 的独立 Worker 测试不是生产横向扩展验收。
- **阶段边界：** 生产九个节点继续不可执行，零真实模型调用；R2/R3/R4 未执行，B05 整体不能关闭。待 R1 验收后再进入 R2。


## B05-R2 风险状态更新（2026-11-12）

- **已补齐：** 两个独立 OS Worker 的同 Job 竞争、续租/自然过期、旧 Token 的真实 SQL 写入拒绝、C1–C8 SIGKILL、成功检查点复用、未知结果阻断、并行 DAG 与取消竞争。证据见 [R2 报告](b05-r2-multi-worker-recovery.md)。
- **未知结果语义不变：** dispatch intent 已记录时，即使测试知道 Fake 尚未进入，也不能用测试知识伪造安全重试。未决 dispatch 优先于取消终结；cancel_requested 保留，聚合 paused、Job outcome_unknown，需要人工核查。
- **外部副作用边界：** NodeRun 行、实际 Attempt 与 Executor 调用分别计数；没有真实 Provider，不保证外部 exactly-once。人工 unknown 恢复/对账接口仍属 High 风险。
- **隔离：** 仅对本轮 ChildProcess handle/PID/nonce 验证后的进程注入信号；独立数据库和私有证据表，无生产故障 API，不改 Lease 时间绕过自然过期。清理仅删除本轮创建资源。
- **仍开放：** PG 网络故障与迁移中断/升级矩阵、压力/容量/背压与生产运维监控；生产 composition root 仍是 API 进程内 Worker，多进程测试不等于正式多实例部署验收。R3/R4 未执行，B05 整体仍未通过。

R2 最终回归：R1 两轮均 21/21，R2 最终版本两轮均 24/24，单元两轮均 410/410，PostgreSQL 两轮均 226/226；各轮失败/跳过均 0。Typecheck、Lint、Build 与 diff check 通过。R2 无阻断项，具备验收后进入 R3 的技术条件；当前停止，未执行 R3/R4。

## B05-R3 风险状态更新（2026-11-12）

- **已实测：** 独立 PG/RustFS 容器的真实中断/恢复；PG 原子性与未知 COMMIT 对账；017–020 迁移失败回滚、带历史数据恢复、双 OS 进程迁移锁。详见 [R3 报告](b05-r3-infrastructure-recovery.md)。
- **最小修复：** Pool 空闲/借出连接 error 不再导致未捕获异常；故障轮询有上限退避；Migration 保留原始故障；Bucket Probe 失败不永久缓存；unknown 投影明确 paused/无有效 Lease。
- **Snapshot 引用完整性：** 独立 DELETE 原先可留下无 Snapshot 的 Execution，回滚探针复现后追加 020 保护。保留父 Execution 删除时既有 cascade；017/018/019 原文不变，不迁移/删除旧数据。
- **仍开放：** outcome_unknown 人工对账/API、真实 Provider 副作用、长时间网络黑洞/HA/灾难恢复与压力容量。R3 不声称外部 exactly-once 或生产高可用认证；R4 未执行。


R3 最终结论：专项两轮均 29/29，R1 两轮均 21/21、R2 均 24/24、全量单元均 410/410、PostgreSQL 均 226/226；各轮失败/跳过均 0。Typecheck/Lint/Build/diff check 通过，专用资源清理完成。R3 无阻断项，具备验收后进入 R4 的技术前置条件；当前停止等待验收，R4 未执行，B05 整体未关闭。

## 2026-11-12｜B05-R4 最终性能与集成增量

详见 [R4 最终验收报告](b05-r4-final-acceptance.md)。L1–L6 按 1/10/50/100 串行与 50/100 Diamond、1/2/4 Worker 各完成三轮；60 秒受控持续负载两轮均清空队列，最终 R4 专项两轮通过。B01–B05 的已列测试范围均有证据；真实 AI 节点、Provider exactly-once、生产 HA 和正式 SLA 仍未验证。

R4 不启动 P09-C，不把本机性能基线当作生产容量或 SLA。P09-B 具备作为 P09-C 稳定开发底座的技术条件，正式关闭等待验收确认。


## P09-C01-G01｜权限投影补充（2026-11-12）

- 缺口：`workflow.read` 允许 Admin/Viewer，但旧 Definition 列表返回原始 payload；TaskRun/Invocation 存在间接读取路径。
- 处理：统一服务端 Summary/Detail projection、凭据递归过滤、关联读取白名单；权限策略本身不放宽。
- 兼容：摘要固定名称、无 nodes/edges；DTO 不作为写入模型。名称编辑只传 name/revision，由服务端保留原图。v2 旧 writer 门禁继续生效。
- 客户端：无 HTTP 响应缓存；身份/角色重读、页面隐藏及退出清理内存；代次隔离迟到响应。已合法交付的数据无法远程撤回。
- 边界：本轮不是通用文本 DLP 或性能容量重新验收；不得将 R4 脚本通过扩大解释为未测负载保证。
- 后续：G01 验收后恢复 C01；节点选择摘要合同需显式设计，不得将脱敏对象当成空执行图。

完整风险、验证证据与状态见 [G01 报告](c01-g01-definition-read-projection.md)。Approved ADR 原文未修改。


## C02-00/01 当前进度（2026-11-12）

Server v2 受控写入及部分 Canvas Chrome 路径已实现；Local v2 与完整两轮回归尚未完成，不满足阶段验收。实际证据与未覆盖范围见 [实施记录](c02-01-definition-v2-write.md)。不得进入 C02-02。


## C02-00/01 完成记录（2026-11-12）

已完成 Binding smoke 与 Definition v2 受控写入；Local/Server、Chrome、全量单元、PostgreSQL、R1～R4 两轮结果及遗留范围见 [C02-01 实施记录](c02-01-definition-v2-write.md)。可进入阶段验收；C02-02 尚未实施。


## G02 验收结果（2026-11-12）

G02 领域服务与 Server API 已验收；服务/API 的覆盖与真实测试证据见 [G02 实施记录](c02-g02-binding-revision-upgrade.md)。C02-02 画布升级 UI、交互和窄屏/键盘体验仍未验证。Server 幂等去重依赖持久化 journal 收据，并在现有写事务内与 Canvas 变更原子提交；不得将其退化为进程内缓存。


## P09-C02-02｜决策与剩余风险（2026-11-12）

- **显式授权：** Approved R1-01 要求显式整组升级、未要求独立确认窗。采用“保存连接并升级当前画布”一次授权；其他 Canvas 不自动更新。未修改 Approved 文档。
- **恢复：** Definition 与 Canvas 无跨存储事务；先持久化操作上下文，再经正式服务/G02 提交。失败保留已保存 Definition 和旧 Binding；同键重试、显式重新预览或结束恢复，不回滚历史。
- **Server 收据：** 原 Definition PATCH 不具备跨刷新稳定重放，新增原事务内的 actor/project/definition/payload 收据和同键串行锁。没有复制 G02 升级逻辑。
- **创作/执行校验：** 未连接必填输入可作为不可执行草稿保存，其他结构/端口/Registry/DAG 不放宽；执行 validator 和持久化验证仍严格拒绝。此调整使第一条 Data 创建、类型修改与删除能够由画布渐进完成。
- **Web Locks：** 真实 Chrome 暴露旧 Binding 服务嵌套申请同项目锁；改为锁内复用 applyChange，并新增非重入锁/浏览器回归。
- **历史与隔离：** 布局 Undo 不回退 Binding，Edge Undo/Redo 产生新 revision 并保留 ID；恢复按 mode/actor/project/canvas 隔离；失活视图不继续 G02 或回写新作用域。
- **UI 范围：** Admin/Viewer 按 G01 隐藏私有图；Server 复用连接组件并支持文本对象画布，未整体迁移 Local 的素材/Agent 工作台。超大画布渲染容量未认证，不能把 R4 runtime 压测解读为 UI 容量保证。
- **验证：** Chrome 23/23、G01/Binding 浏览器回归及连续两轮完整回归均通过；详情见 [C02-02 报告](c02-02-canvas-visual-connections.md)。不包含真实付费模型、C02-03/04 或 C03。

## P09-C 历史规划：代码核对与待决策（2026-11-12，已由顶部批准取代）

本轮产品确认 P09-A/B/C01/G01/C02-01/G02/C02-02 已验收。新计划：[C02-03](c02-03-canvas-workflow-execution-plan.md)、[C02-04](c02-04-workflow-results-asset-integration-plan.md)、[C03](c03-end-to-end-production-validation-plan.md)，三者状态均为 **Proposed / Pending Approval**。本表批准前不进入新功能开发。

### 本次代码核对结论

- Server `WorkflowExecutionApi.create` 接受 schemaVersion 1/2；Scheduler 已实现三类边语义，R1 用 v2 Fake 做实际 HTTP/Worker 验证。早期 B04“创建仅 v1”与错误文案中的 v1 不再代表当前能力，不据此重复开发 Server Adapter。
- Local `WorkflowService.prepareStart` 显式拒绝 v2；现有 v1 Mock 不能充当 v2 执行兼容。生产九个 Registry 节点均不可执行。
- 取消已有持久请求/检查点；终态 safe retry 仍返回 503，unknown 人工对账未提供，不能在 UI 绕过。
- NodeExecutor 输出为 PortValues；当前校验不支持 material.*，asset-version 非空字符串校验不等于归属/存在校验。State 提交成功 Attempt 尚未形成完整素材/版本血缘闭环。
- ArtifactSource 已有 workflowExecutionId，NodeRun.outputRefs 仍为 string[]。不新增平行 Provenance 系统。Server 通用 Asset 写路由仅接受 manual/task 且写入 mock:false，不能直接用于保留 Workflow Fake 来源。
- Local Review 是运行中审批语义，成功 Run 新产物的事后审核不能直接调用；Server Review 写入为 501。Local Export 能生成真实文件，Server 只创建快照，generate/download 为 501。完整交付必须依赖 E。

对应代码链接与详细影响见三份计划的“当前能力基线”，结论来自读取代码与已有测试，不是本轮重新执行测试的结果。

### 历史待决策建议（已由顶部产品批准取代）

| ID | 决策问题 | 建议方案（待批准） | 未批准/不同选择的影响 |
| --- | --- | --- | --- |
| PC-01 | 新 C03 依赖 D/E，但原 D 又依赖 C accepted | 将 D 的 C 前置明确为 C01/C02-01/G02/C02-02 + C02-03 工程接入；D 输出能力→C02-04→E→C03；F 保留最终集成职责 | 保留原“全部 C”解释会产生循环；不能选择下一个阶段并声称依赖满足。仅调整路线图，不改 Approved 合同 |
| PC-02 | C02-03 是否必须双模式执行 v2 | 先验收 Server Fake 工程接入及 Local v2 明确不可用/隔离；不宣称执行能力全等。Local v2 实际运行另设前置适配方案，仍复用既有服务/相同图语义 | 若要求本阶段双模式可运行，Local v2 适配为必做前置；不得降级 v1、调用 Server 代跑或造第二引擎；核心迁移需另批 |
| PC-03 | 是否把安全 retry 纳入 C02-03 | 保留当前能力门禁；网络命令恢复可用，终态 retry/unknown 人工对账仍由后续 Runtime 工作负责 | 若要求可点击重试，须先补持久 lineage、新 Execution/TaskRun IDs、输出复用验证及并发权限测试，不能直接重新 create 冒充 |
| PC-04 | 输出合同、第一次版本提交及 Mock 来源归谁负责 | D 负责可执行媒体节点的持久化输出边界；C02-04 复用结果、版本服务和交接。批准最小端口/类型/Attempt/固定版本/Material/checksum/mock/收据规则；先版本化保存再供下游引用，不重复入库 | 未批准合同不能启动媒体资产化；Server 来源 allowlist/mock:false 必须受控适配；冻结字段变更另走最小 ADR，不在本轮默认批准 |
| PC-05 | 已生成新资产如何进入 Review，导出是否要求已批准 | 完整审核/导出由 E 实现；优先评估独立“事后资产审核”命令，保留终态 Run 与旧快照；产品须明确审核目标固定版本、三种决定含义及导出资格 | 现有 Local open 前提不满足，Server 501；C02-04 仅交接/门禁，C03 完整链路被阻断。不得偷偷将终态回退、复制改写快照或新增角色权限 |
| PC-06 | C03 工程与 AI 验收如何表述 | 允许 C03-ENG 在 E 就绪后独立验收；C03-AI 需 D 真实 Executor 和单次模型/费用授权。缺 E 时仅评审部分链路证据 | ENG 不代表真实 AI；部分证据不关闭完整 C03，不关闭 D/E/F；规划批准不授予付费调用权限 |

历史 PC-04 中“D 首次版本化保存”的所有权建议为 **Superseded**；当前 D1 仅负责 Run Output 持久化，首次 AssetVersion 与 Provenance 由 C02-04 负责。六项方向决定已批准，具体输出 DTO/提交时序尚须实施前核对契约，不能据此修改 Approved 原文。

### Approved 契约兼容与最小调整

三份提案在 Definition 唯一权威、固定 Binding/revision/snapshot、三类边、权限投影、不可变 AssetVersion、NodeRun refs、幂等/unknown 等方面沿用五份 ADR 与 Graph Contract，**没有发现必须立即修改 Approved 原文才能完成规划的冲突**。

已发现的是范围/前置不匹配：C03 与原 D 的顺序循环、Local v2 能力差异、结果提交与 D 的重叠、事后 Review 与旧服务前提不一致。最小调整为 PC-01 的路线图门槛细化，以及 PC-02～06 的能力与验收边界；不是宣布这些调整已经获批。若后续输出 binding 或审核适配必须改变冻结字段/状态，先提交差异与最小 ADR，停止依赖该变更的实现。

### 新增风险登记

| 风险 | 级别 | 控制与验收 |
| --- | --- | --- |
| 用旧文档判断 Server 仅 v1，重复建 Runtime | High | 以 API/Scheduler/R1 当前代码为准，EX-02；不改历史报告制造新事实 |
| Local 门禁被当作双模式执行完成 | High | PC-02 明确批准口径；EX-08；C03 Local 全链路无实现则 Blocked |
| Fake JSON 被称为素材/真实 AI | High | AS-01/03/04；C03-ENG/AI 分开，真实字节回读与 mock 来源连续 |
| 先创建版本后又由结果 UI 重复创建 | High | PC-04 明确所有权，端口/Attempt/动作身份与持久收据去重；AS-05/06 |
| 为事后审核回退终态或覆盖快照 | High | PC-05；E 独立适配/必要 ADR，旧 Run 不变；E2E-05 |
| 快照记录/501 被算作审核导出完成 | High | E2E-05/06 必须实际决定/下载并校验文件；阻断不得计通过 |
| 取消/命令恢复与终态重试混淆 | High | EX-06/E2E-12；503 与 unknown 明示；后续 retry 新 IDs |
| 图规模、长期保留、生产容量仍未确定 | Medium | 保持 C/F/运维开放项；不自设 SLA、保留天数或用 R4 替代 UI 压测 |

本轮仅申请规划审批。没有新增模型调用、数据迁移、删除历史数据或业务代码改动；不提交/推送/合并，Notion 不在本轮操作范围。

## 历史记录｜当时开放问题与同步结论（2026-11-12）

六项方向决定已批准，不再重复请求批准。仍需产品确认：P09-F 与 C03 的最终退出责任、真实 AI 独立验收与 F 关闭关系、Studio 完整 v2 编辑/实时多页同步/草稿冲突协调的后续排期，以及大图 UI 性能、保留与生产 SLA 指标。D1/E1/D2 的详细接口与恢复规则仍待实施前审查，不创建正式 D/E 子阶段号。详见 [F/C03 重叠与来源核对](implementation-plan.md)。

本轮未发现编号治理必须修改 Approved ADR/Graph Contract 的冲突；若后续“输出先持久化、后建版本”需要改变已冻结的媒体成功/下游引用时序，必须报告最小契约差异，不能用本次路线图批准代替契约批准。本轮只完成文档同步，C02-03 为 Approved / Ready，未启动开发。

## 治理收敛决策登记（2026-11-12，Draft）

GD-01～05 的依据、效力及待确认内容集中于 [治理决策记录](governance-convergence.md#决策清单与当前效力)，不取代六项已批准 PC 决定：

- GD-01：建议 D1 作为输出持久化能力门禁，不单独设正式阶段；防止为编号拆分增加重复 Service/Runtime。
- GD-02：输出持久化与首次版本提交时序仍有契约审查阻断；不得在终态后补写原 Run/Attempt，也不能让 D1 抢先创建首次版本。需要改变冻结条件时另提最小 ADR。
- GD-03：建议 C03 关闭仅表明声明模式的核心业务工程链路通过，F 负责发布就绪；F 新名称、关闭标准及 C03 Fake 结项措辞待批准。
- GD-04：建议真实 AI 独立验收复用 E2E-11，D2 负责实现，F 按批准发布范围消费结果；模型授权仍须独立明确。
- GD-05：完整 Studio v2 编辑、实时通知和草稿冲突协调保持未覆盖需求；优先级、归属、发布门槛待产品确认。

Notion 最新页尾未包含这些新增草案，差异已登记，未覆盖远端已批准治理表。本轮不修改业务、Approved ADR/Graph Contract 或历史证据，不运行模型、迁移或开发验收。

## D1 / GD-02 本轮技术风险与待审决策

| 风险 / 决策 | 实际缺口 | 推荐处理 / 当前状态 |
| --- | --- | --- |
| OD-01 / GD-02 | 旧生成流程的“先版本”与普通媒体持久输出的语义需审定 | 明确普通输出与显式 save-asset 节点；不得隐式转换或终态回填。Draft，必要时最小 ADR，详见 [契约差异](gd-02-output-commit-contract-draft.md) |
| OD-02 | 当前 Attempt 没有稳定媒体槽位，动态 multiple 跨 Worker 会重枚举 | operationId 唯一绑定 Attempt、至多一 batch、slot outputId 唯一；manifest 一次冻结；Attempt 仍为 inline 正文，legacy Reader 不回填 |
| OD-03 | material.* 定义与 Runtime 能力不一致；sniff 不是完整解码；项目/Run 配额未定 | 首版只 JSON/Text/Boolean/PNG/JPEG；50 MiB/16,384 px/40 MP/256–512 MiB/10 秒硬边界；配额缺配置则媒体关闭 |
| OD-04 | 过期 running 被直接转 immutable unknown；commit 只认原 token；双 Worker/取消可能竞争 | running→unknown 前分流；原 Attempt token + 当前 job/recovery lease 联合 CAS；已知本地失败转运维阻断，unknown 不重调、不复活 |
| OD-05 | Server Material 固定 mock:false、资产路由 source 仅 manual/task | 复用 MaterialRef.mock 与 ArtifactSource.workflow；详细 lineage 留 receipt/ledger。仅若改冻结必填字段才提 ADR |
| OD-06 | 孤儿标记不等于可删，Workflow 输出/unknown/promotion 尚无保护根 | 7 天仅无引用 staging/orphan；候选与删除时双检；deletion_pending/pin 串行；committed output 保留策略另批 |
| GD-02 tx 能力 | 现有 Asset API 同 tx 可写 Version/Material/source snapshot/HTTP receipt，但不含受信 workflow provenance、semantic promotion receipt 或 Node success | 结论 Not Supported End-to-End；最小提取 tx-bound AssetPromotionService，备选 durable Promotion Operation；本轮不实施 |
| 恢复阻断表达 | 已知完整结果若本地提交长期失败，直接把 Attempt 变 unknown 将失去安全恢复口 | 推荐 operation recovery_blocked + job 运维门禁、Attempt 保持 running；若 ADR 不允许该映射，先提最小差异，不走终态复活 |
| E1 既有缺口 | Server Review 写/决策与 Export generate/download 未可用，Shared Review 活动状态门禁不等于事后审核 | 作为 E1 依赖保留，不伪称 D1/C02-04 已打通交付 |

完整参数、备选方案、审批边界见 [D1 待决策表](d1-run-output-persistence-design.md)。以上是技术审查请求，不重复审批既有六项产品方向，不修改 Approved 契约。
