# P09｜依赖、验收职责与开放需求收敛

> **C03 复审（2026-11-13）：** C03-ENG 以固定版本 Text 非审核导出为当前交付范围。E1-B / Review **Deferred**，事后审核、Approved 和 Review ID 作为交付前置均 **Superseded**。Text API/PG 闭环通过，C03 保持开放，待确认 v2 入口并补同 Run Chrome 串联。 见 [C03 最终开发验收复审](c03-final-development-review.md)。下文相关旧门禁保留为历史。

> **现行治理（2026-11-13）：** 开发验收与生产发布门禁分离，C02-04B 开发已关闭，生产发布仍阻断；D1 整包未关闭，G03 非生产审查 **Accepted / Closed**，发现项继续独立跟踪。见 [G03 审查报告](g03-architecture-review.md)。下方旧状态与门禁为历史记录，现行规则见 [现行验收矩阵](acceptance-matrix.md)和[当前实施计划](implementation-plan.md)。

> **OD-03 修订（2026-11-13，产品负责人批准）**：仅 C02-04B 独立 PNG/JPEG Worker。监管接受并开始执行启动请求时，以单调时钟固定绝对截止。启动、读取、结构/CRC、完整像素与元数据检查共用 30 秒。到期禁止成功并立即整组终止。清理同时受终止后 2 秒和请求起算 32 秒上限约束，仅用于回收与确认。超窗锁定执行名额和隔离环境，记录安全事件，人工处理。超时、取消、异常退出均不可成功。实际越界样本判失败。下文旧数值保留为历史或独立 Worker 范围外的 D1 约束。


## 2026-11-13｜验收阻断修复候选

D1 当前仍为 **Implementation Complete / Acceptance Blocked**。当前环境无法证明原生解码硬内存预算，媒体关闭；已补的 PG/HTTP/S3/清理进程故障证据及未执行项见 [修复记录](d1-fix-verification.md)。旧版本的两轮通过不适用于修复候选。C02-04/E1/D2 不启动，不自行关闭 D1。

## 最新实施授权补充

2026-11-13：D1 实施及同一代码指纹的连续两轮完整工程检查已完成，状态为 Implemented / Pending Product Acceptance，实际结果、DP 索引及保留风险见 [D1 实施记录](d1-implementation.md)。本记录不构成产品阶段关闭或 C02-04 开发启动授权。

产品已批准 D1-01～05 实施、GD-02 类型化提交原则、首版 JSON/Text/Boolean/PNG/JPEG、500 MiB/Run 与 5 GiB/Project 暂定媒体配额、七天无引用 staging/orphan 宽限、recovery_blocked 映射及版本化 Snapshot additive 扩展。实施与验收状态以 [D1 实施记录](d1-implementation.md) 为准；下方 Draft/Not Run 描述保留为此前设计审查历史。C02-04/E1/D2 未启动，C02-04 仍等待 D1 产品验收及其自身资产提交契约审定，不因代码交付自动 Ready。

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

## 当前治理决定效力（2026-11-12）

| 记录 | 当前决定 / 边界 |
| --- | --- |
| GD-01 | Approved：D1 是 C02-04 前置能力包/验收门禁，不新增正式阶段；DP 细则仍需对应技术审查与实际证据 |
| GD-02 | C02-04 技术设计门禁；本轮 [时序契约草案](gd-02-output-commit-contract-draft.md) 已定向修订，Draft / Pending Product Approval。媒体/版本门槛和恢复协议尚未批准，不解除 C02-04 阻断 |
| GD-03 | Approved：C03 负责 Fake 工程业务闭环；F 为 Production Readiness & Operational Assurance，退出细则待定 |
| GD-04 | Approved：D2 负责真实 AI Workflow Executor，真实 AI 生产另行验收；F 是否包含其发布范围门槛仍待明确 |
| GD-05 | Approved：未覆盖 Studio v2 编辑、实时通知、跨页刷新、草稿协调为 Backlog，未宣布完成/取消 |

历史 C02-03 交付仅有执行接入与测试证据；旧 C04 的安全 JSON 摘要部分由本阶段覆盖，正式持久输出/版本/结果对象继续由 D1/C02-04 承担；旧 C05 的唯一图/固定版本边界沿用，完整编辑与同步仍在 Backlog。8 个当前 C 编号、5 个 Superseded、7 环节依赖链保留；不新建 D/E 子阶段。Notion 的治理决策已读取同步，实施完成情况尚待产品确认并由 ChatGPT 更新远端，不能声称 Notion 已关闭此阶段。

## 历史草案正文（方向决定已由顶部 Approved 记录取代）

日期：2026-11-12。原草案状态：**Governance Draft / Pending Approval**。本文件是治理决策记录，不是新阶段、开发授权或验收报告。编号与六项既有批准决定继续以 [实施计划](implementation-plan.md) 的当前治理表及 Notion 最新正式治理节为准；本文件的新增建议未获批准，不覆盖这些决定。

## 来源核对与差异登记

本轮重新读取 [Notion 正式路线图](https://app.notion.com/p/411ac9046c55812aa3c6cdbab9339cdb)，页面最后编辑时间为 2026-11-12T10:43:23.492Z（北京时间 18:43:23）。依据页尾“六项决策正式批准”和“阶段编号治理”两节，不采用页首早期“P09 未启动”作为当前状态。响应未提供 truncated/unknown_block_count 标记，实际收到完整治理表；页面 verification 为 unverified，不将连接器读取当作代码独立审计。本轮仅读取 Notion，Notion 的维护仍由 ChatGPT 负责。

| 核对项 | Notion 最新正式基线 | 本地 / 本轮处理 |
| --- | --- | --- |
| C01、C02-00、C02-01、C02-G02、C02-02 | Closed，部分带 Approved 前缀 | 五项关闭状态一致；历史验收结果不动 |
| C02-G02 名称 | Binding Revision Upgrade Guard | 本地保留上轮用户批准短名 Binding Revision Upgrade；Guard 作为同一范围的来源原名，非新阶段 |
| C02-03 名称、状态、前置 | Canvas Workflow Execution；Approved / Ready for Development；已关闭基线及 B Runtime | 本地 Approved / Ready 为归一化简称；未启动开发，不额外依赖 D1 |
| C02-04 名称、状态、前置 | Workflow Results & Asset Integration；Approved / Blocked by D1 | 一致；D1 验收内容本轮提出详细草案，不将“已明确名称”当作依赖满足 |
| C03 名称、状态、前置 | End-to-End Production Validation，注明 Fake 工程闭环/真实 AI 独立验收；Blocked by C02-04 and E1 | 一致；批准的是分开验收。C03 何时可标 Closed 的精确口径见下方新增草案，不能擅自关闭 |
| 顺序、执行主体、重试、输出/版本分工、审核/导出、Fake/AI 分开 | 六项决定已批准；C02-03 → D1 → C02-04 → E1 → C03 Fake → D2 → 真实 AI | 保留，未新增正式 P09-D1/D2/E1，也未把整个 D 变为 C03 前置 |
| Superseded | 旧 C02-03 一致性、旧 C02-04 回归、旧 C03 Execution Interaction、旧 C04 Result Projection、旧 C05 Studio 同步 | 五项保留；编号替代不代表需求完成或取消，逐项覆盖见实施计划与本文件开放清单 |
| P09-F | 历史 Integration / 本地 Integration & Validation；最新正式治理节未批准新名称 | 本轮建议名称 Production Readiness & Release Validation 尚未进入 Notion 正式治理；登记为待批准差异，保留旧名及旧范围 |
| 新增治理细则 | 最新正式治理节尚无 D1 门禁详细矩阵、C03/F 关闭细则或 Studio 后续排期 | 本地仅新增 Draft；不能宣称这些草案已与远端获批同步 |

## D1：Run Output Persistence 的业务含义

D1 解决“节点产生了结果，但结果还不能稳定交给资产服务”的问题。可查询的 Attempt JSON、内存 blob URL 或 UI 成功文本，不足以证明媒体字节存在、归属正确、可恢复且不会重复生成。旧 C04 Result Projection 中“输出持久化/校验/恢复”迁入 D1；“资产版本、来源、预览和画布固定引用”迁入 C02-04；“运行状态和安全摘要”迁入 C02-03。拆分的是职责，不新增第二套输出仓库或执行状态。

**建议 GD-01：D1 继续作为 P09-D 下的能力包和 C02-04 的前置验收门禁，不设独立正式阶段。** 可以独立提供门禁证据和缺口清单，但不申请“P09-D1 阶段关闭”；D1 通过也不等于 P09-D 完成。C02-04 的资产实现必须等门禁通过；规划/接口审查可先进行，不能据此解除 Blocked。

依赖：C02-03 提供 Canvas→既有 Server v2 Runtime 的命令和查询工程入口；D1 在此后验证可信输出交接。D1 不反向成为 C02-03 的前置。C02-04 消费 D1 结果并首次建版本；E1 消费固定版本；C03 验证交付链路。D1 用隔离 Fake Executor 验证真实持久化即可，不依赖 D2 或付费调用，不要求先完成整个 D/E。

### 最小交付与排除范围（建议）

- 受信任 Runtime/Service 将输出与 project、Execution、NodeRun、Attempt、端口、固定 Definition revision 关联；身份从权威记录派生，客户端不能自报来源。
- JSON/text 采用现有可持久化 PortValues；媒体采用既有 MaterialStorage/私有对象存储与 metadata，实际回读字节、checksum、类型和大小。端口类型范围由正式合同评审确定，不能把当前不支持的 material.* 写成已可用。
- 固定输出身份、输入摘要及幂等收据；同键同内容返回原结果，同键不同内容拒绝；保留 Fake/mock 来源；没有真实调用就不伪造 Invocation、模型版本或 usage。
- 提供服务层可信读取/交接能力及安全摘要；实际 HTTP 路径、DTO、持久字段和索引待实现前审查。本轮不冻结新 Output 表或枚举，不复制 Workflow 状态。
- 可定位的持久化操作与失败恢复：字节已保存但 metadata/收据失败、响应丢失、Worker 换主、权限撤销，均能恢复已知结果而无需重新调用 Executor。
- 不包括首次 AssetVersion 创建/追加、Canvas 结果对象、Review/Export、真实模型接入、全量孤儿清理平台或留存策略。沿用现有引用保护与 Journal，未确认保留期前不删除历史数据。

### 数据契约与状态流转约束

证据基线：[Graph Contract](graph-contract.md)、[执行/恢复 R1-03](execution-design.md)、[ADR P09-03](adr/03-execution-state-recovery.md)、[资产集成](asset-integration.md)、[隐私 R1-05](asset-integration.md#r1-05隐私与生命周期合同approved) 与 [ADR P09-05](adr/05-workflow-data-privacy.md)。Approved R1 与较早的设计流程须区分，不把所有初稿步骤视为冻结合同。

| 约束 | 门禁审查要求 |
| --- | --- |
| 关联与固定快照 | 从同项目 Execution/NodeRun/Attempt 推导来源，固定 Definition revision/端口 manifest/输入；不能查询 latest 后重解释历史输出 |
| 输出类型 | 当前成功 Attempt PortValues 与媒体 Material/AssetVersion 引用分开说明；NodeRun.outputRefs 仍为版本 ID string[]，TaskRun 使用 ArtifactRef[]；不能向 outputRefs 写 Material ID 冒充版本 |
| 幂等与并发 | Node operation 复用 execution/nodeRun/attempt 身份，输出槽位派生稳定写键；提交校验 revision、状态与 fencing，旧 Worker 不能覆盖新结果 |
| 恢复 | “已产生结果→暂存字节→提交 metadata/收据→交给资产服务”只是操作检查点说明，不是新增领域 enum；沿用 Journal/Receipt/Invocation 与现有 Run 状态 |
| 未知结果 | 能证明成功已暂存时恢复本地提交；已发送但不知结果时沿用 outcome_unknown 门禁，不重新生成，不推测成功 |
| 权限与来源 | Owner/Editor 按既有命令权限写入，Admin/Viewer 仅安全摘要；读取、恢复和下载重新校验成员与项目；私密参数不进入 Canvas、公开 source 或日志；Local/Server 不互为成功回退 |
| Mock 与版本不可变 | 隔离 Fake 字节必须保留 mock 标记；C02-04 首次建版本后不得重写历史 Version、Run snapshot 或已提交 Attempt |

**阻断 GD-02：媒体节点成功与首次版本提交的时序尚未审定。** 现有资产设计描述先保存 Material/AssetVersion 再提交输出；执行恢复 R1-03 要求按 operation/checksum 恢复同一 Material/Version/Invocation、下游引用固定版本。最新产品分工则明确 D1 持久化输出、C02-04 首次建版本。两者可按“D1 交付持久化原语，Runtime 提交过程中调用 C02-04 所属的版本服务能力”组织职责，但这只是候选整合方式，不能预先认定已满足契约。

须提交最小输出/版本交接时序，明确媒体 Node 何时 succeeded、下游 asset-version 何时可见、取消/失败后如何恢复、Run 终态后显式另存是否适用。禁止默认 Run succeeded 后补写原 refs/snapshot；禁止 D1 提前创建首次版本违反产品分工。若需要改变冻结的字段/状态/恢复条件，先报告最小 ADR 差异并等待批准。此阻断针对相关媒体交接与 C02-04 解锁，不阻塞 C02-03 的 Fake JSON 工程接入或文档工作。

### D1 最小验收矩阵（草案，不是新增阶段）

下列 DP 为本文件检查行标识，不是正式 P09 阶段编号；当前全部 Planned / Not Run。

| 检查 | 必须证明 | 范围 / 证据 |
| --- | --- | --- |
| DP-01 | 重启/刷新后定位同一输出，固定 project/execution/node/attempt/port/revision；无内存假持久化 | Server HTTP/Service + PG；Local 已有资产存储组件独立验证，不宣称 Local v2 可执行 |
| DP-02 | 媒体真实回读字节，checksum/size/type 一致；JSON/text 结构合法；无效、损坏、缺失对象安全失败 | 私有存储/metadata；合成小型素材，端口媒体合同获准后执行 |
| DP-03 | 同键单一输出、并发单赢家；不同内容冲突；旧 Worker fencing 拒绝 | 持久收据、并发与租约失效注入 |
| DP-04 | 字节/metadata/收据各检查点失败、响应丢失、服务重启后续传；Executor 调用计数不增加 | 故障注入与权威查询，不直接改库造成功 |
| DP-05 | 跨项目/跨模式、四角色、成员撤销及 source/日志/下载旁路均拒绝或投影 | Local 共用能力 + Server 权限/隔离；G01 回归 |
| DP-06 | Fake/mock 标记完整；来源引用不可伪造；真实调用才存在 Invocation/usage | 输出与后续版本交接的来源断言 |
| DP-07 | 已发送未知结果维持阻断；取消不启动新副作用；终态不复活；已知结果可恢复提交 | Runtime 状态与 operation 证据，无自动重调模型 |
| DP-08 | GD-02 时序经审查，C02-04 可通过受控服务消费同一输出并去重；既有 refs/不可变约束满足 | 合同审查 + 契约/集成测试；资产版本端到端事实由 AS-02/04/05/06 验收 |

建议门禁通过条件：以上适用项全部有实际证据，必要输出合同/时序已审定，没有未处理的跨项目、重复生成或不确定结果问题；不以 skipped/摘要接口通过掩盖缺媒体能力。不适用项必须说明批准的范围及理由，不能裁掉 C02-04 实际需要的输出类型。沿用 [总矩阵](acceptance-matrix.md) 的权限、失败恢复和两轮回归记录要求，D1 存储检查无需另造正式 UI；C02-04/C03 再用正式 UI/Chrome 验证交接。只有门禁经确认通过，才可将 C02-04 从 Blocked 改为 Ready；本轮不改变状态。

未完成 D1 的实际风险：刷新即丢失结果、悬空文件/版本引用、重复生成及潜在重复费用、同一输出重复建版本、未知结果误重放、跨项目访问、Fake 来源被洗掉，以及无法追溯/审核/导出。C02-03 的输出摘要不能替代这些门禁证据。

## C03 与 P09-F 的验收边界（建议 GD-03）

| 维度 | P09-C03 End-to-End Production Validation | P09-F 建议名 Production Readiness & Release Validation |
| --- | --- | --- |
| 责任 | 核心业务生产流程闭环：Canvas → Workflow → Asset → Review → Export | 整体运行保障与发布就绪；保留原 Integration 范围，不删除历史职责 |
| 核心断言 | 跨模块身份/固定版本/来源与执行结果可追溯；审核结果传递、Approved 导出字节正确；项目隔离、刷新、失败/安全重试后的业务一致性 | 性能与资源、长期稳定、并发/异常恢复、数据完整性、部署环境、回归、发布范围与已知限制、发布门禁及回滚证据 |
| 前置 | C02-04 与 E1 通过，复用 C02-03/D1 与既有基线；Fake 不要求真实模型 | 所声明发布范围对应的能力通过验收，引用 C03 及相关模块证据；不能反过来成为 C03/D1 前置 |
| 重叠处理 | 提供业务一致性、隔离、恢复和导出证据包 | 可复用同代码版本、环境、fixture、权限模型下的有效证据；规模/持续时间/部署不同则补测，不能把 C03 常规故障用例当生产负载证明 |
| 关闭含义（草案） | C03-ENG 核心生产链路通过，注明 Fake、模式与范围；不代表真实 AI 完成或允许发布 | 仅在声明发布范围的运行、部署、回归及风险门禁有证据后判断发布就绪，不替代业务验收或模型授权 |

C03 的 E2E-01～10/12 对应 Fake 工程业务闭环，E2E-11 真实 AI 单列。建议 C03 在工程验收通过后可按“Closed — Fake engineering scope”结项，真实 AI 验收单独保持 Blocked/Not Run 直到 D2 和调用授权就绪；此关闭措辞是新增草案，现有批准仅明确可单独验收，不足以直接把 C03 当前阶段改 Closed。F 改名亦待批准，不覆盖现有 P09-F Integration 名称。

F 不设置未经批准的数值门槛。本次指令末尾停在“发布门”，本草案仅将其归入发布门禁类别；性能阈值、长稳时长、部署拓扑、资源预算、缺陷阻断等级、风险接受人与发布批准人均列待确认，不推断为既定标准。F 不以文档勾选替代实际部署/恢复/回滚证据。

## 真实 AI 调用验收归属（建议 GD-04）

已批准：D2 在 C03 Fake 工程验收之后，真实 AI 生产独立验收；付费调用必须另外明确授权。

建议责任分三层：D2 负责真实 Workflow Executor 的受控 Provider 适配、凭据/调用安全、真实 Invocation/usage/模型版本、能力门禁及输出/失败恢复；真实 AI 生产验收复用 C03 的 E2E-11 和业务链路断言，证明真实调用产物经 D1/C02-04/E1 到 Approved 正式导出；F 负责评估该能力是否属于本次发布及其运行风险，不重新承担 Executor 实现。

D2 的单节点真实调用成功不能关闭完整生产验收；真实 AI 生产通过也不能替代 F 的长稳/部署门禁。若发布范围包含真实 AI 生产，则建议真实 AI 独立验收成为 F 发布门禁的前置；仅内部 Fake 工程验证不能标真实 AI 产品发布就绪。发布范围及 F 关闭与真实 AI 验收的关系须产品批准，本轮不创建正式阶段号、不调用模型、不新建平行 Runtime。

真实 AI 证据应关联 project/definition revision/execution/taskRun/nodeRun/attempt、真实 Invocation/供应商返回的模型版本与用量、Material checksum、AssetVersion/来源、Review 与 Export checksum；供应商不提供的字段写明缺失，不编造费用/版本。凭据不进报告。阻断条件包括未实现 D2、GD-02 未解决、存储/审核/导出缺口、凭据/预算/额度/调用授权未明确；分别标 Blocked/Not Run，不能由 Fake 成功抵消。

## 未覆盖需求登记（建议 GD-05；需求标签不是阶段号）

证据沿用 [旧需求覆盖登记](implementation-plan.md)、[C02-01 报告](c02-01-definition-v2-write.md)、[C02-02 报告](c02-02-canvas-visual-connections.md) 及 [Studio 实现](../../../src/phase04/WorkflowServiceWorkspace.tsx)。本轮只读规划核对，不重新做功能验收。

| 需求标签 | 需求与当前覆盖 | 依赖 / 后续验收建议 | 状态 |
| --- | --- | --- | --- |
| ST-V2-EDIT | Studio v2 列表/边只读已有；完整参数、端口、三类 Edge 编辑未完成 | 复用同一 Definition Service/Registry/Revision；Canvas 与 Studio 双入口写后回读、错误/权限/并发回归 | Open / 待规划 |
| ST-REFRESH | Canvas/Studio 显式读取正式 revision 已部分覆盖；新 revision 不自动改固定 Binding | 区分“有更新提示”和“绑定升级”；验证已保存版本可显式刷新读取、旧 Run snapshot 不变 | Partial / 待补验收 |
| ST-LIVE | 多标签/多页面实时更新通知未有完整交付证据 | 明确事件/刷新策略与失联恢复，不复制执行图、不自动升级其他 Canvas；通知/重连/迟到响应测试 | Open / 待规划 |
| ST-DRAFT | 并发草稿、Studio 未保存编辑与 Canvas 写入/G02 升级协调未完成 | 产品先决定保留、显式重载/冲突解决策略；不能默认自动合并或丢草稿；并发单赢家与用户草稿保留验证 | Open / 待规划 |
| RP-DURABLE | 旧 C04 正式输出字节持久化、checksum、身份、恢复 | D1 门禁 DP-01～08；GD-02 时序审查 | Open / Blocked by contract review |
| RP-ASSET | 旧 C04 首次版本/来源、预览/历史与 Canvas 固定结果引用 | C02-04 AS-01～09，依赖 D1；E1/真实 AI 不提前混入 | Open / Blocked by D1 |

这些需求不因 Superseded 完成或取消，也不默认纳入 C02-03、C03 或 F。F 可发现其影响发布的缺口，但无权通过验收任务暗中增加完整 Studio 开发范围。产品需确认优先级、归属与是否为特定发布门禁，之后再决定是否需要正式阶段号；本轮不新增编号或排定日期。

## 决策清单与当前效力

以下表格保留历史草案当时效力；当前批准方向以顶部“当前治理决定效力”及最新状态为准，GD-02 本轮技术稿仍待审。

| 治理记录 ID | 建议 / 待决策 | 当前效力 |
| --- | --- | --- |
| GD-01 | D1 作为 P09-D 能力包及 C02-04 前置验收门禁，无独立正式阶段 | Draft / Pending Approval；现有能力包身份及 Blocked 状态继续有效 |
| GD-02 | 审定输出持久化、首次版本创建、媒体成功/下游读取的交接时序；必要时最小 ADR | Open / 相关媒体实现阻断；不修改 Approved 契约，不阻塞 C02-03 Fake JSON |
| GD-03 | C03 负责业务工程闭环，F 负责整体运行/发布；F 改名与 C03 Fake 关闭口径 | Draft / Pending Approval；当前编号、名称与阶段状态保持 |
| GD-04 | D2 实现真实 Executor，独立真实 AI 验收复用 E2E-11；按发布范围决定 F 真实 AI 门禁 | Draft / Pending Approval；已批准分开验收与模型授权边界保持 |
| GD-05 | 未覆盖 Studio/同步/草稿需求单独排期，明确对发布的影响 | Open / 待产品确认；不重复开发已验收部分 |

批准前不将这些草案写入 Notion 的 Approved 治理表，也不把它们作为已批准开发范围。若产品批准，仅更新明确批准的项；保留本次差异及历史证据。所有阶段退出仍需要真实实施/验收报告，本轮仅交付规划与文档检查结果。

## 本轮文档验证结果

7 份文档（新增本记录、更新原六份计划）完成检查：135 个本地链接及锚点有效；8 个当前正式编号唯一，5 项历史 Superseded 保留；批准实施链 7 个环节、6 条依赖无循环。三份阶段计划原有 42 个必要章节、30 项 EX/AS/E2E 矩阵及六项批准决定保留；另有 8 项 DP 门禁草案，均未声称执行通过。

`git diff --check` 与未跟踪 Markdown 的显式行尾空白检查通过。与本轮起始哈希快照相比，仅原六份规划文件修改及本记录新增；业务代码、Approved ADR/Graph Contract、历史验收证据、其他既有未提交文件未变。未运行功能测试/Chrome/真实模型，未改写 Notion，未提交/推送/合并。本轮完成治理草案后停止，等待产品确认新增建议。

## D1 / GD-02 技术审查进度（2026-11-12）

D1 设计文档与 GD-02 时序草案已按产品审查意见定向修订，尚无技术契约批准或代码实施。推荐使用普通 JSON/媒体的 Output Commit，以及显式 save-asset 的 Version 门槛；“所有媒体先版本”的历史解读风险、unknown 不可变和新 owner fencing 均已登记，不能靠草案自行解除。OD-01～06 已形成最终推荐稿，效力仍为 **Draft / Pending Product Approval**；GD-01 能力包身份、GD-03/04 验收职责和 GD-05 Backlog 方向沿用既有批准。

| 决策 | 最终推荐 | 审批前效力 |
| --- | --- | --- |
| OD-01 | Attempt JSON 为 inline 正文权威；普通 JSON/媒体仅在 Output Commit 后 NodeRun succeeded；显式 save-asset 必须固定 AssetVersion Commit 后成功；多端口原子发布、终态不回写 | Pending；不改变现有 Runtime |
| OD-02 | operationId 唯一绑定原 Attempt；至多一个 batchId；每 `(batch,port,item)` 唯一 outputId；动态 manifest 一次冻结；新 Reader 兼容 legacy Attempt JSON | Pending；仅批准后追加迁移/Writer |
| OD-03 | 首版仅 JSON/Text/Boolean/PNG/JPEG；50 MiB、16,384 边长、40 MP、256/512 MiB 解码预算、10 秒超时；项目/Run 配额缺失即关闭媒体 | 硬安全边界推荐明确；容量数值仍需产品确认 |
| OD-04 | running→unknown 前按 durable evidence 分流；原 Attempt token + 当前 Job lease 联合校验；双 Worker/取消以 CAS 线性化；未知不重放，恢复阻断交运维 | Pending；不修改 SQL019、不允许终态复活 |
| OD-05 | Simulation 逐跳保留为 Output.simulation → MaterialRef.mock → workflow AssetVersion source；放宽 Server false-only DTO，详细 lineage 留 receipt/ledger | Pending；最小方案不改冻结契约 |
| OD-06 | 7 天仅无引用 staging/orphan；引用根双检、unknown 保护、deletion_pending 竞争；committed output 不适用 7 天 | Pending；批准前不启用自动删除 |

GD-02 代码核对结论：现有 Asset API 已有同一 tx-bound PG 事务基础，可组合 Version、Material 关联、source snapshot 和 HTTP receipt；但缺受信 Workflow provenance、Simulation DTO、semantic promotion receipt，以及固定 Version 输出发布/NodeRun Success 的同事务组合。因此最终状态是 **Not Supported End-to-End / Minimal Refactor Proposed**，不是现状已满足。优先提取无事务所有权的 AssetPromotionService 供 Workflow publisher 共享同一 PoolClient；若不可行，采用持久 Promotion Operation 的两事务恢复备选。

旧 C04 的持久化需求：D1 已进入设计审查，未完成；版本/预览/Canvas 引用仍由 C02-04 承担；摘要由已关闭 C02-03 覆盖。旧 C05 唯一图/Revision 边界沿用既有基线，完整 Studio v2、实时通知、跨页刷新和草稿协调未覆盖项继续 Backlog。编号 Superseded 不代表这些需求取消或完成。

Notion 最新 C02-03 关闭、C02-04 D1+GD-02 阻断、C03 依赖与本地当前状态一致。本轮两份技术草案未写回 Notion、未获批准；不得将“治理一致”描述为“新增技术契约已与 Notion Approved 同步”。

## 2026-11-12｜D1 / GD-02 定向修订验证

本轮只修改 D1、GD-02、治理收敛及必要的实施计划/验收矩阵/风险记录。6 份目标文档共检查 163 个本地链接，无断链；Markdown 围栏成对，OD-01～06、DP-01～08 与批准依赖链均可定位。`git diff --check` 通过；因 phase-09 目录在当前工作区整体未跟踪，另对 6 份目标文件执行 `git diff --check --no-index /dev/null <file>` 与行尾空白检查，均无错误。业务代码、SQL、Approved ADR、Graph Contract、历史验收证据不在修改范围；其他既有未提交改动保持不动。

未运行功能测试、单元/PG/Chrome、Typecheck/Lint/Build或两轮回归，D1 DP-01～08 全部 Planned / Not Run；没有真实模型调用、数据迁移、Notion 写入或提交/推送/合并。D1/GD-02 继续 Draft / Pending Product Approval，C02-04 仍阻断。完成文档检查后停止，等待产品最终批准。
