# P09-C02-03｜Canvas Workflow Execution

## 2026-11-12｜当前状态：C02-03 已关闭，D1 / GD-02 设计待审

产品本轮明确确认 C02-03 **Approved / Closed**；已只读核对 Notion 最新关闭记录（页面最后编辑时间 2026-11-12T11:35:57.133Z，verification: unverified），与用户指令一致。关闭依据沿用原实施报告/历史测试证据，本轮没有重新执行功能验收；以下较早的“等待产品确认 / In Progress / Ready”记录保留为历史，不再表示当前状态。Notion 仍由 ChatGPT 维护，本轮未写远端。

D1 技术设计已形成 **Draft / Pending Review**：[D1 模型、代码审计、API 与 DP-01～08](d1-run-output-persistence-design.md)；[GD-02 时序、状态机、失败恢复及契约差异](gd-02-output-commit-contract-draft.md)。D1 是能力包，不新增正式编号。既有成功 Attempt JSON 已持久化；媒体值/稳定输出身份/提交恢复尚未实现，不能把本轮设计记作功能通过。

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

状态：**Approved / Closed**。产品确认日期：2026-11-12。本计划保留历史范围与验收条件，实际结果沿用 [实施与验收报告](c02-03-canvas-workflow-execution.md)；本轮未重跑历史测试。D1 只进入设计审查，不重新开启本阶段。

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

从 Canvas 选择已绑定的 Workflow 固定 revision，发起、查询和恢复已有 Workflow Runtime 的运行视图。Canvas 只发送命令、投影运行事实；Definition v2 仍是唯一执行图，WorkflowExecution / NodeRun / TaskRun 仍是唯一运行记录。

## 当前能力基线

P09-A、B、C01、G01、C02-01、G02、C02-02 按本轮产品指令视为已验收，保留其历史报告。C02-02 的 Chrome 23 项及两轮每轮 849 次测试执行是历史证据，本轮未重跑。

| 核对对象 | 实际能力与缺口 | 代码或证据 |
| --- | --- | --- |
| Definition / Canvas | Local 与 Server 已有 v2 writer、revision、三类连接、固定 Binding 和 G02 整组升级；无须重做 | [C02-02 报告](c02-02-canvas-visual-connections.md)、[连接适配器](../../../src/app/service-access/connection-ports.ts) |
| Server 创建入口 | 已接受 schemaVersion 1/2，按传入 revision 读图、校验、固化 snapshot、原子创建 Task/TaskRun/Execution/Job；错误文案仍残留“v1 only”，不能据此误判实现 | [WorkflowExecutionApi.create](../../../server/src/modules/workflow-runtime/api.ts)、[R1 HTTP 测试](../../../scripts/p09-b05-r1-http-e2e.test.mjs) |
| Server 调度 | 版本精确匹配 Executor；data 传值并形成依赖，dependency 只排序，reference 不调度、不扩展 scope；已有 lease/fencing、检查点、失败及取消 | [Scheduler](../../../server/src/modules/workflow-runtime/scheduler.ts)、[R1](b05-r1-http-e2e.md)、[R2](b05-r2-multi-worker-recovery.md)、[R3](b05-r3-infrastructure-recovery.md)、[R4](b05-r4-final-acceptance.md) |
| 可执行能力 | 生产 Registry 的九个 manifest 全部 executable=false；Fake 仅测试显式注入。现有 Agent Provider 能力不等于 Workflow Executor 已接入 | [Registry](../../../src/infrastructure/repository/workflow-node-registry.ts)、[Executor](../../../server/src/modules/workflow-runtime/executor.ts) |
| 查询与控制 | 已有 list/detail/nodes/logs、取消请求与权限校验；成功 Attempt 安全 outputs 仅 Owner/Editor 可读。retry 经状态/权限校验后仍返回 503，不创建新 Run；无公开 pause/resume 或 unknown 人工对账闭环 | [API](../../../server/src/modules/workflow-runtime/api.ts)、[Router](../../../server/src/api/business-router.ts) |
| Local | Service/Repository 已保存 v2；旧 start 显式返回 UNSUPPORTED_SCHEMA，不能执行 v2，既有 v1 Mock 不能作为替代 | [WorkflowService.prepareStart](../../../src/services/workflow/workflow-service.ts)、[Repository](../../../src/infrastructure/repository/workflow-repository.ts) |

结论：**不需要重建 Server Definition v2 Runtime Adapter**；需要 Canvas 命令/查询适配与能力门禁。若要求 Local v2 也实际运行，则 Local 兼容适配是明确前置缺口，不能降级到 v1，也不能悄悄调用 Server。

## In Scope

1. 选择当前 Canvas 的一个已绑定 Definition 组，显示固定 revision；读取该 revision，不自动选择 latest。多个 Workflow 独立展示，跨流程不合并执行。
2. 接入 all / single / dependencies 三种已有 scope，显示目标节点与固定输入版本；未绑定但属于同 Definition 的上游节点在运行列表中可见，不自动插入 Canvas 对象。
3. 发起命令经 Facade/Service Port，服务端重新验证图、输入、权限、Registry、幂等与能力。草稿可保存不表示可执行，客户端禁用按钮不能替代服务校验。
4. 按 Execution/NodeRun 查询状态、安全错误、成功输出摘要与历史列表；进度使用已完成节点数/选中节点数，不伪造耗时百分比。
5. 刷新、重新打开和网络恢复后读取权威记录；取消沿用现有请求与最终状态区分。安全重试未实现时明确禁用，不把新建 Run 冒充 retry。
6. 测试装配下使用既有 Fake Registry/Executor 完成 Chrome → HTTP → PG → Worker → 查询闭环；生产装配保持能力关闭，文案明确“测试执行”，不得称为真实 AI 生成。

## Out of Scope

真实模型、付费调用、Workflow 媒体 Executor、资产写入、Review/Export 实现；独立客户端调度器；终态 retry lineage、人工 unknown 对账、Condition 分支；改写历史快照、自动 G02 升级、第二套执行状态、画布引擎重写。

## 前置依赖

- 本范围及 [六项决定 PC-01～PC-06](risks-and-decisions.md) 已获批准；当前 Approved / In Progress，实施与验收证据独立登记，不自行关闭。
- C02-02 基线保持；G01/Approved ADR [01](adr/01-canvas-workflow-binding.md)、[02](adr/02-workflow-definition-v2.md)、[03](adr/03-execution-state-recovery.md)、[04](adr/04-server-api-authorization.md)、[05](adr/05-workflow-data-privacy.md) 不变。
- 已批准 PC-02：本阶段 Server Fake 工程闭环 + Local v2 诚实能力门禁；这不是 Local/Server 执行能力全等验收。如果产品要求双模式 v2 运行，必须先补 Local 适配方案与实现验收；复用既有 Service/Repository 与相同图语义，禁止第二套引擎。涉及核心结构迁移另提方案。
- 已批准 PC-03：只允许安全幂等重试；现有 retry 保持门禁，不以新增 retry lineage 阻塞 Canvas 接入，后续由 Runtime 所属范围补齐。

## 领域与 API 影响

复用 `/api/v1/projects/:projectId/workflows/executions` 的 POST、GET、`:id`、`:id/nodes`、`:id/logs`、`:id/cancel`、`:id/retry`；请求保持 Approved scope/inputs/modelOverrides 合同。当前 modelOverrides 非空被拒绝，UI 不提供虚假配置。

前端新增窄命令/查询 Port，不增加第二个 execution API。可增加只读 capability 投影以准确解释不可用原因；字段、版本兼容和权限须在实施中评审，不在本提案冻结新 HTTP 合同。复用同键创建返回原结果，检查创建响应丢失、取消同键重放和 revision 冲突的实际行为；若现有取消收据不足，补齐既有 API/Journal，不能声称已具备统一控制幂等。

Canvas 不持久化 NodeRun 或完整输出。刷新定位可保存作用域化 executionId/命令键/请求摘要，或从正式历史查询恢复；不保存 Prompt、凭据或第二份图。重试 lineage 未实现时不得改写旧 Execution/TaskRun，未来正式 retry 必须新 IDs。

## UI/UX 范围

延续 Industrial Creative 与既有 shadcn/Radix 控件；执行区默认折叠，保留自由画布移动、缩放、连线、Undo/Redo。选定运行的 revision 与当前 Binding 不同时显示版本差异，只按 definitionId/revision/nodeId 匹配节点，不把旧运行状态贴到新图。

运行状态区分 pending、running、paused/outcome_unknown、终态；NodeRun 仍用既有枚举，不引入持久化 queued 状态。queued、租约等仅按正式查询派生。错误提供安全原因与可用操作；未知结果只提示待核查，不能提供“再试一次”。Admin/Viewer 仅看安全摘要，不显示 G01 已隐藏的私有图。键盘焦点、Tab/Enter/Escape、aria-live、窄屏互斥面板和 reduced-motion 纳入 impeccable 检查。

## Local / Server 范围

| 模式 | 本提案建议交付 | 明确限制 |
| --- | --- | --- |
| Local | 保留 v2 创作、Binding、历史数据；能力门禁、不可用原因、模式隔离及既有 Local 功能回归 | v2 start 仍不可用；不制造本地成功运行，不回落 v1，不连云端代跑 |
| Server 生产装配 | 正式查询/历史/权限/取消接入；无可执行 manifest 时阻止创建并解释原因 | 无真实 AI 运行 |
| Server 隔离测试装配 | v2 Fake 实际 HTTP/PG/Worker/Chrome 链路 | 测试能力不注册到生产，不暴露生产测试后门 |

同一可用命令的固定版本、幂等、错误语义须一致；能力差异显式呈现。此差异按已批准 PC-02 作为阶段退出口径；不宣称 Local v2 可执行。

## 权限与安全要求

Owner/Editor 可执行；Admin/Viewer 只读摘要。Owner 可取消项目内运行，Editor 仅本人运行；重放、轮询和 Worker 副作用边界重新授权。账号切换/降权/退出立即清除旧详情与轮询，迟到响应不能写入新作用域。跨项目 Definition、Execution、TaskRun、输入版本、cursor 与幂等收据均拒绝；凭据不进入 UI、日志或恢复存储。

## 数据一致性与失败恢复

提交前持久化稳定请求身份；超时使用同键重试/查询，不创建重复 Run。运行后编辑 Definition/G02 不影响旧 snapshot。网络离线只改变连接提示，不伪造 Run 终态。取消成功响应不等于节点已停止；重新查询直至正式终态或 outcome_unknown。多页轮询使用相同 Execution 与作用域，版本变化时重新读取，停止旧请求回写。跨刷新恢复不复用其他账号、模式或项目数据。

## 测试矩阵

以下为获批验收条件；实际覆盖和执行结果逐项映射到 [实施报告](c02-03-canvas-workflow-execution.md)。原条件保留，不以规划文本代表通过。

| ID | 场景 | 必须断言 / 证据 |
| --- | --- | --- |
| EX-01 | 多 Workflow / revision / G02 | 当前组固定版本；编辑后旧 snapshot hash 不变；不改其他 Canvas；Service + PG + Chrome |
| EX-02 | all / single / dependencies | ancestor closure 正确，reference 不调度，data 传值，dependency 不传值；不相关分支不运行；API/Executor spy |
| EX-03 | 草稿/端口/未知 Registry/归档 | 输入缺失、非法端口/环、不可执行 manifest 等拒绝；无 TaskRun/Job 副作用；生产 Registry 无 Fake |
| EX-04 | 重复点击/响应丢失/多标签 | 同键同载荷同 Run，不同载荷冲突；固定 revision；重放仍授权；真实 PG 并发 |
| EX-05 | 刷新/离线/历史分页 | Run/Node 状态由存储恢复；cursor 绑定过滤和项目；旧 revision 可读；Chrome |
| EX-06 | 取消/失败/unknown/retry | queued 与 running 取消，权限与 revision 冲突；503 retry 和 unknown 拒绝无新 Run；R1～R3 回归 |
| EX-07 | 四角色/隔离/迟到响应 | 摘要/详情与输出分级；跨项目、降权、退出和切模式无泄漏；HTTP + Chrome |
| EX-08 | Local v2 能力门禁 | UNSUPPORTED_SCHEMA/能力提示，无隐式降级、迁移或 Server 请求；旧 Local 功能仍可用 |
| EX-09 | 交互/布局 | 键盘、焦点、窄屏、状态文字、自由画布、连线和 Undo/Redo 不退化；Chrome |

## Chrome 验收要求

隔离 profile、测试项目、合成数据；实际从 Canvas 按钮发起和跟踪 Fake 运行，不能仅在 console 调 API 冒充 UI 验收。覆盖 EX-01/04/05/06/07/08/09，记录桌面与窄屏截图、实际尺寸、失败诊断、用例数量和 fixture 版本。生产装配另测无 Executor 的不可用路径；端到端测试不得依赖真实模型或开发用户数据。

## 完成标准

规划批准、前置依赖满足后，EX-01～09 全部有实际证据；Local 能力差异必须按 PC-02 批准口径报告。按 [总验收矩阵的后续阶段回归门槛](acceptance-matrix.md) 连续两轮全量回归，精确记录通过/失败/跳过/取消，不沿用 849 作为未来固定数字；Chrome 单独验收。没有真实模型时只申请 Canvas 执行接入与 Fake 工程链路验收。

## 风险与待决策事项

PC-01/02/03 的顺序、Server 主体/Local 门禁与安全 retry 决定已批准。旧报告的“v1 only/无 Scheduler”是历史状态，实施应引用本次代码核对，不能改写历史报告掩盖演进。生产节点不可执行是明确产品限制，不以测试成功替代。100/500 节点 UI 性能及预算属于 C/F 后续验收，不用 R4 Runtime 性能代替。

## 治理收敛对本阶段的影响（Draft）

本阶段输出摘要不替代 D1 输出持久化门禁；D1 不作为本阶段新前置。GD-02 媒体/版本时序问题留给相关交接能力审查，C02-03 保持已批准 Server Fake JSON 工程范围与 Local v2 门禁，不提前建设媒体存储、资产版本或 Studio 同步。详见 [治理收敛记录](governance-convergence.md)。本轮阶段状态不变，无新增实施或验收结果。

## 关闭后的 D1 边界

本阶段已由产品关闭，运行快照/权限/Canvas 状态投影继续作为基线。新 [D1 输出设计](d1-run-output-persistence-design.md) 与 [GD-02 草案](gd-02-output-commit-contract-draft.md) 不追溯扩大本阶段成功条件，也不将其 Fake JSON 证据称为媒体/AssetVersion 证据。Run/Node retry 仍未解禁，真实 Executor 仍后置 D2。
