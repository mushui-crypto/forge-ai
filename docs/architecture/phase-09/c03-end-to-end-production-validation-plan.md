# P09-C03｜End-to-End Production Validation

> C03 Development Acceptance **Accepted / Closed**，同 Run Chrome 5/5。预置可执行 v2 Definition，正式 UI 从 Canvas 绑定开始。E1-B / Review 继续 Deferred，生产发布 Blocked。 [C03 最终验收](c03-final-development-review.md)。下方复审与原记录保留为历史。

## 当前有效开发计划｜2026-11-13

C03-ENG 以固定版本 Text 非审核导出为当前交付范围。E1-B / Review **Deferred**，事后审核、Approved 和 Review ID 作为交付前置均 **Superseded**。Text API/PG 闭环通过，C03 保持开放，待确认 v2 入口并补同 Run Chrome 串联。

适用场景为 E2E-01～04、06～10、12，按复审矩阵复用证据。E2E-05 与 E2E-06 的事后审核前置 **Superseded**。E2E-06 验证固定 Text AssetVersion、来源、真实 UTF-8 字节及 SHA-256。E2E-11 独立。执行中安全审批及权限保持适用。当前缺口只补同 Run Chrome 串联，并确认是否从预置 v2 开始。固定双轮与无关全量回归的旧要求 **Superseded**。以下旧计划和结果保留为历史，冲突处以本节和复审矩阵为准。 [C03 最终开发验收复审](c03-final-development-review.md)

## 2026-11-13｜C03-ENG Text 子链路实测通过

同一 Canvas Fake Run 的 Output → Text Promotion → 固定 AssetVersion → E1-A 下载已取得部分链路证据。完整 C03 保持开放，事后 Review 与正式导出政策仍是完整 ENG 前置。以下历史计划保留。 [C03 Text 实测](c03-text-fake-acceptance.md)

## 2026-11-12｜当前状态：C02-03 已关闭，D1 / GD-02 设计待审

产品本轮明确确认 C02-03 **Approved / Closed**；已只读核对 Notion 最新关闭记录（页面最后编辑时间 2026-11-12T11:35:57.133Z，verification: unverified），与用户指令一致。关闭依据沿用原实施报告/历史测试证据，本轮没有重新执行功能验收；以下较早的“等待产品确认 / In Progress / Ready”记录保留为历史，不再表示当前状态。Notion 仍由 ChatGPT 维护，本轮未写远端。

D1 技术设计已形成 **Draft / Pending Review**：[D1 模型、代码审计、API 与 DP-01～08](d1-run-output-persistence-design.md)；[GD-02 时序、状态机、失败恢复及契约差异](gd-02-output-commit-contract-draft.md)。D1 是能力包，不新增正式编号。既有成功 Attempt JSON 已持久化；媒体值/稳定输出身份/提交恢复尚未实现，不能把本轮设计记作功能通过。

当前：C02-04 **Approved / Blocked by D1 + GD-02**；C03 **Approved / Blocked by C02-04 + E1**。顺序保持 C02-03 → D1（含 GD-02 审查）→ C02-04 → E1 → C03 Fake 工程验收 → D2 → 独立真实 AI 生产验收。P09-F 为 Production Readiness & Operational Assurance，退出细则仍待定；Studio/同步/草稿未覆盖项仍在 Backlog。

本轮仅申请 OD-01～06 技术审查：类型化成功/版本门槛、输出与快照扩展、首版媒体/配额、已知暂存恢复的 fencing、Fake 来源兼容、清理保留策略。没有修改 Approved ADR/Graph Contract、业务代码或历史证据。GD-02 尚未批准；D1 未实施，DP 全部 Planned / Not Run，C02-04 不解除阻断。

## 历史记录｜2026-11-12 C02-03 实施与验收记录索引

Canvas 固定 v2 Revision 的预检、同键启动、正式 Run/NodeRun 状态投影、取消、刷新与历史恢复已实施。Local 明确不支持执行；生产 Registry 仍无启用的 Workflow Executor，Fake 仅隔离测试装配。Run Retry / Node Retry 保持安全禁用。实际接口、EX-01～09 证据、Chrome 和连续两轮回归详见 [C02-03 实施与验收报告](c02-03-canvas-workflow-execution.md)。本地状态保持 **Approved / In Progress，等待产品验收确认**，不自动关闭或进入 D1。

## 历史记录｜2026-11-12 Approved 治理及 C02-03 开发授权

已读取 Notion 路线图最新“治理收敛｜新增决策批准”节（last edited：2026-11-12T10:59:16.111Z）。D1 为 C02-04 前置能力包/门禁，不新增正式阶段；C03 负责 Fake 工程业务闭环；P09-F 当前规划名为 **Production Readiness & Operational Assurance**，负责生产就绪及部署/监控/故障恢复/隔离/安全/容量/备份/回滚保障，详细退出标准待定；D2 负责真实 AI Workflow Executor，真实链路另行验收。Studio v2 编辑、实时通知、跨页刷新和草稿冲突协调的未覆盖部分进入 Backlog。

GD-02 为 C02-04 的技术设计门禁，具体 Output Commit→可选 AssetVersion Commit→下游读取时序尚未批准，不阻断 C02-03 Fake JSON。批准依赖仍为 C02-03 → D1（含 GD-02 审查）→ C02-04 → E1 → C03 Fake → D2 → 独立真实 AI 验收，无循环；F 不重复业务验收。原五项 Superseded 和关闭历史保留，不新增 D/E 正式编号。

本轮明确授权 C02-03 实施，状态 **Approved / In Progress**；C02-04/C03 保持既有 Blocked。下文上轮 Draft/待确认/本轮仅规划等记录为历史；已批准的上述职责方向以本节为准，具体技术契约和 F 退出标准仍未批准。不修改 Approved ADR/Graph Contract，不实施后续能力，不自行宣布 Closed。

## 历史记录｜2026-11-12 治理收敛草案（已由顶部批准更新）

已重新读取 Notion 最新正式治理节，现有编号、六项批准决定、状态与依赖继续有效。[治理收敛记录](governance-convergence.md) 登记新增差异、D1 最小门禁、C03/F 边界、真实 AI 验收归属及未覆盖需求。GD-01～05 是治理记录 ID，不是阶段号；新增建议为 Draft / Pending Approval，不能当作 Approved 实施范围。P09-F 现有 Integration 名称保留，Production Readiness & Release Validation 为待批准建议名；C02-03 仍为 Approved / Ready，本轮不开发。

状态：**Approved / Blocked by C02-04 + E1**。核对日期：2026-11-12。仅规划验证范围，未开始执行。本阶段不承担未实现的 D/E 业务开发。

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

## 阶段目标

验证 Project → Definition v2 → Canvas Binding/三类连接 → Run → 持久化结果 → AssetVersion → Review → Export 的可追溯链路，明确每一段的执行环境、真实能力和未覆盖依赖。

已批准分两类证据：**C03-ENG：Fake Executor 工程闭环**；**C03-AI：真实模型 AI 生产闭环**。它们是本阶段验收维度，不新增批准阶段。只通过部分路径时记录“部分链路已验证 / 阻断”，不得称为完整端到端生产完成。

## 当前能力基线

| 环节 | 当前实际能力 | 验证缺口 |
| --- | --- | --- |
| 项目、v2、Binding、Edge/G02 | 已有 Local/Server 持久化、权限与连接验收 | 后续执行与结果尚未接入 Canvas |
| Server Runtime | v2 Fake HTTP/PG/Worker、状态、取消、snapshot、lease/fencing、恢复已在 B 验证 | 生产 Registry 不可执行；safe retry 未实现；Fake 不是 AI |
| Local Runtime | 既有 v1 Mock 流程 | Local start 拒绝 v2；不能用旧流程替换本阶段的 v2 起点 |
| Workflow 结果/资产 | 成功 Attempt JSON 输出查询；独立 Asset/Version/Material 能力 | 正式媒体输出绑定、版本关联和 Canvas 结果投影待 C02-04/D |
| Review / Export | Local 有审核操作与真实文件构建；Server Review 只读、Export 仅快照 | Server 完整审核与可下载产物依赖 E；Local 事后审核不自动适配成功 Run 的新产物 |

证据来源：[C02-02](c02-02-canvas-visual-connections.md)、[B05-R4](b05-r4-final-acceptance.md)、[C02-03 代码核对](c02-03-canvas-workflow-execution-plan.md)、[C02-04 代码核对](c02-04-workflow-results-asset-integration-plan.md)。本轮未重新执行这些历史测试。

## In Scope

1. 实际 UI 创建/选择隔离项目、创建 v2 Definition、绑定 Canvas、创建正式连接；记录稳定 IDs/revisions，保留普通自由创作操作。
2. 按 scope 发起与跟踪 Run，查询固定 snapshot、节点、错误/结果与历史；刷新和切页面后保持同一运行身份。
3. 经正式持久化接口创建/关联 AssetVersion；回读字节及 checksum，检查来源、旧版本和重复命令。
4. 在 E 能力就绪时提交审核并验证 Owner 的 approve/request changes/reject，核对持久化状态与审核目标固定版本。
5. 根据已批准导出政策创建、生成并授权下载真实文件，解析 manifest、checksum、来源版本和审核证据；记录失败恢复。
6. 跨角色、项目、模式、并发、多标签、断网、服务重启与权限撤回验证；复跑既有基线，记录实际结果与阻断。

## Out of Scope

补建 D 模型/媒体 Executor、E Review/Export 功能；新 Runtime/资产系统；部署生产基础设施/HA/SLA 认证；真实付费调用的默认授权；更改 Approved 合同、恢复策略或历史数据。发现缺陷回到所属阶段修复并重验，不能在 C03 静默扩大范围。

## 前置依赖

| 验收维度 | 必须具备 | 未具备时的结论 |
| --- | --- | --- |
| C03-ENG 到资产子链路 | C02-03 工程接入、C02-04 输出/资产合同和实现；同一测试装配下的 Fake 与真实持久化 | 仅可记录已完成步骤，不能称完整工程闭环 |
| C03-ENG 完整工程闭环 | 上述能力 + P09-E 正式 Server Review、二进制 Export/下载和审批政策 | Review/Export 501 只能证明正确门禁，不算审核/交付成功 |
| C03-AI 完整生产闭环 | C03-ENG + P09-D 正式模型 Executor、Invocation/usage/素材来源、E；明确模型/费用/额度授权与环境凭据 | 未授权或 Executor 缺失标 Blocked / Not Run；不调用模型，不申请 AI 生产验收 |
| Local 完整 v2 链路 | PC-02 若要求 Local 执行，需 Local v2 适配及相应 Review/Export 交接完成 | Local 模块级验证不能拼接为 Local v2 端到端成功 |

已批准 PC-01：C02-03 → D1 → C02-04 → E1 → C03 Fake 工程验收 → D2 → 独立真实 AI 生产验收。真实模型不是 Fake 工程验收前置；E1 是完整工程交付前置。P09-F 原 Integration 范围保留，具体与 C03 的关闭责任仍待确认，详见 [重叠分析](implementation-plan.md#p09-f-与-c03重叠与待确认边界)。

## 领域与 API 影响

仅消费各阶段已批准 Service/API；验证跨域身份关系，不新建“全链路完成”事实表。每个证据 bundle 记录 projectId、definitionId/revision、canvasId/revision、executionId、taskRunId、nodeRunId/attempt、assetId/versionId/materialId、reviewId、exportId/file checksum。测试报告是证据，不成为应用运行状态。

现有 `ArtifactSource.workflowExecutionId` 与固定 snapshot 提供追溯；不增加重复 lineage 字段。API 实际缺失或合同不符必须列为阻断并交回所属阶段；测试不得绕过权限直接写库伪造成功。数据库查询仅用于独立断言，API/Service 可用于准备合成前置数据。

## UI/UX 范围

复用 Canvas、执行/结果面板、Asset、Review、Export 页面；真实鼠标/键盘走完整用户路径，按 impeccable 评审层级、错误恢复、焦点、状态文本、窄屏和 reduced-motion。保持现有 Industrial Creative，不为验收造另一套演示页面。Fake/Mock 与真实模型标识在全链路可辨；权限不足不能显示误导成功入口。

## Local / Server 范围

每份证据明确 mode 与 capability：Local IDB 字节/版本/审核/导出验证，Server Fake PG/对象存储工程验证，Server 真实 Provider 验证分别统计；不得从一个模式拷贝成功状态补另一个模式。Local v2 不可执行时，相关全链路记录阻断，保留能力门禁和旧功能回归证据。共同可用能力按相同版本、幂等、来源和错误语义验收。

## 权限与安全要求

Owner/Editor 编辑/执行/资产写入/申请审核/创建导出；审核决策仅 Owner。Admin/Viewer 仅读安全摘要；导出下载按当前 policy 为 Owner/Editor，不能将 asset.read 等同 export.download。Editor 仅可取消本人运行。全链路包含跨项目 IDOR、cursor、收据重放、降权、退出、签名下载与日志/source/manifest 敏感字段检查。真实凭据留服务端，测试证据不含用户私密数据或密钥。

## 数据一致性与失败恢复

同时检查业务记录、Journal/Receipt、Attempt 和真实文件，不只看 UI 文字。模拟创建响应丢失、运行中刷新、Worker 安全检查点重启、素材已写版本未提交、版本已写 Canvas 未提交、审核提交中断、导出上传/下载失败；每次恢复都重新授权，并保持原固定版本。已知成功不重复提交，未知副作用不自动重放；资产版本、审核决定和文件收据不因双击或并发重复产生。

## 测试矩阵

所有行当前均为 Planned；实施报告使用 Passed / Failed / Blocked / Not Run / Not Applicable 并说明原因。Blocked 不计通过，也不能用 skipped 隐藏依赖。

| ID | 端到端场景 | 必须断言 / 依赖 |
| --- | --- | --- |
| E2E-01 | 项目→v2→Binding→三类 Edge | 固定版本/ID、合法端口、错误连接拒绝；正式 UI 创建；C02-02 |
| E2E-02 | Canvas→Run→状态/历史 | 同一 Execution/TaskRun；scope/节点状态与 PG 一致；刷新恢复；C02-03 |
| E2E-03 | 运行后编辑/升级 | 旧 snapshot/input/输出引用不变，新运行使用明确选定 revision；C02-03 |
| E2E-04 | 输出→AssetVersion→Canvas | 字节 checksum、来源、版本不可变、刷新/旧版预览、无重复；C02-04/D 输出能力 |
| E2E-05 | 提交审核→三种决定 | 目标版本固定、Owner 权限、幂等及失败恢复；未通过版本按批准政策处理；E |
| E2E-06 | 审核→Export→下载 | 实际文件可读取，manifest/版本/checksum 正确；非仅记录；E |
| E2E-07 | 断网/响应丢失/并发/重启 | 同键原结果、冲突保留、检查点恢复、unknown 阻断；跨域收据一致 |
| E2E-08 | 四角色/跨项目/切模式 | 每段身份和来源校验、投影、下载、降权/迟到响应隔离 |
| E2E-09 | 键盘/窄屏/原画布 | 可完成核心流程；自由创作/连接/Undo/Redo 无回归；Chrome |
| E2E-10 | Fake 工程标识 | Fake 仅测试装配；落盘素材仍明确 Mock；无真实 Provider 调用计数；C03-ENG |
| E2E-11 | 真实 AI 生产 | 明确授权后最小真实调用，Invocation/usage/模型版本→文件→版本→审核→下载可追溯；C03-AI |
| E2E-12 | 取消/重试边界 | 取消请求与终态分开；未实现 retry 返回能力门禁；若未来启用则新 Run IDs/lineage 且旧 Run 不变 |

## Chrome 验收要求

实际 Chrome 独立 profile/合成项目，按 E2E-01～10/12 记录逐步 UI、请求 IDs、存储审计和最终下载校验；E2E-11 在单独明确授权时运行。桌面与窄屏、键盘、刷新/角色切换均需证据；API 夹具不替代 UI 步骤。完整工程链路中任何关键步骤被 mock UI、501 或直接造库记录替代，均不得标完整通过。

## 完成标准

- C03-ENG 完整验收需 E2E-01～10/12 在声明模式内通过，且 E 的 Review/Export 真实工作；单元/PG/Fake 不等于真实 AI。
- C03-AI 完整验收还需 E2E-11、D/E 依赖与实际调用授权；未运行则明确保持未验收。
- 执行 [总矩阵](acceptance-matrix.md) 的两轮完整回归，Chrome 和真实 Provider 验证单独列示；记录每条命令通过/失败/跳过/取消和证据版本。
- 已批准 PC-06 允许单独申请 C03-ENG 验收，但阶段整体不得因此标“AI 生产链路完成”；缺少 E 时只能申请部分证据评审。

## 风险与待决策事项

PC-01 已解除旧循环；PC-05 已确定事后审核和 Approved 正式导出；PC-06 已区分 Fake/真实 AI。F 与 C03 的最终退出责任、真实 AI 验收与 F 关闭关系仍待产品确认。容量/100 与 500 节点 UI 性能目标、长期保留和生产 SLA 仍待 C/F 或运维决策，不由本轮设置数值。真实模型授权不由规划审批隐含授予。

## 治理收敛对本阶段的影响（Draft）

建议本阶段承担 Canvas→Workflow→Asset→Review→Export 业务闭环，F 承担整体运行保障及发布门禁。Fake 工程结项与真实 AI 独立验收分开；允许将 C03 标记 Closed 的具体措辞、F 改名/退出标准及真实 AI 与发布门禁关系仍待 GD-03/04 批准。复用 E2E-11 验证 D2 后真实 AI 业务链路，不把真实调用成功或 C03 Fake 成功当成 F 发布就绪。详见 [治理收敛记录](governance-convergence.md)。本轮阶段状态不变，无新增实施或验收结果。

## D1 / GD-02 对验收前置的影响

C02-03 已关闭仅满足执行入口基线；[D1 设计](d1-run-output-persistence-design.md) 和 [GD-02 草案](gd-02-output-commit-contract-draft.md) 尚未获批或实施，不能计作 E2E-04 的输出/版本证据。C03 继续 **Approved / Blocked by C02-04 + E1**，负责 Fake 工程业务闭环；D2 后的真实 AI 生产独立验收，F 为运行保障且退出细则未定。设计中识别的 Server Review/Export 缺口留 E1，不由 C03 验收任务偷偷实现。
