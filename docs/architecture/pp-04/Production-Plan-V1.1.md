# Production Plan V1.1 能力审查与研发方案

状态：方案待确认
审查基线：GitHub main = 1aced0117b7edc7067538bc46cf970c1cc1f04d4；本地 codex/pp-04 在该基线上增加三个 PP-04 提交 91684b2、040ffc4、2ab441a。GitHub Connector 确认 main SHA 与本地 origin/main 一致。常规 Git 网络连接当前不可用，本次远端核对使用 GitHub 仓库 API。
审查范围：当前仓库源码、迁移、接口、PP-04 验收记录和现有 D03 / PP-02 测试。未连接生产环境，未读取或修改生产数据。

## 结论

现有代码已具备 Production Plan 不可变修订、任务 DAG 校验、Agent Runner 与 Worker、Workflow 任务运行及成果选择、Agent 文本和图片工具、Skill Worker、执行 Trace、恢复策略，以及受隔离 Fixture 保护的批次调度器。

生产闭环的主要缺口在连接层和生产策略层。Agent 任务 Run 还未通过统一的 Production Task 执行关系管理。Workflow 的批次/调度代码虽已存在，但当前只有隔离 Fixture 环境开放。成果确认表与输出候选合同面向 Workflow Output。任务卡片没有多选和阶段执行入口。Agent 单任务执行没有在任务详情内展示完整暂停、继续、取消和历史恢复交互。费用追踪记录 Token 用量，但没有统一的货币费率和批次预算结算。

因此 PP-05 至 PP-10 不需要建设六套系统。建议共享一套“固定修订的任务选择与执行请求”，复用 Agent Run 与 Workflow Runtime，使用 Production Batch 管理用户授权的多任务调度，复用现有 Invocation、Trace、AssetVersion 和成果修订。先完成单任务与成果确认合同，再推广到多选和阶段任务。

## 完整能力矩阵

| 能力 | 当前实现 | 当前限制 | V1.1 处理 |
| --- | --- | --- | --- |
| Production Plan 修订 | brief 确认、发布修订、冻结快照、草稿并发版本校验和修订 lineage 已实现。任务依赖通过拓扑排序校验，拒绝缺失依赖和循环。 | 任务结果与生产策略通过不同记录路径关联。 | 保持现有计划表和不可变快照。新的成果审查策略随新修订写入默认值，旧修订沿用既有读取规则。 |
| Agent Execution Plan / Runner | 已有 Director 规划、授权、Run、Invocation、Worker、工具注册、步骤依赖、文本 Artifact 和画布文本/图片工具。 | Plan 是 Agent Run 的执行步骤，不是 Production Task 的批次调度器。PP-04 将任务合同保存在 agent_run_details JSON 中，结果投影也查询该 JSON。 | 把每次任务尝试显式关联至现有 Production Task 和 Revision，执行继续交给 Agent Runner。 |
| Workflow Runtime | 已有不可变 Workflow Revision、输入绑定、执行、Output 读取和结果候选。Production Task 可引用固定 Workflow 版本。 | 批次功能受 fixtureEnabled 限制，正式生产接口返回 CAPABILITY_UNAVAILABLE。 | 保留 Workflow Runtime 和输入/结果处理，把同一授权调度入口扩展到经过正式配置允许的 Workflow。 |
| Production Task 批次 | 已有 Production Batch、所选 Task 配置快照、显式开始、幂等收据、依赖状态、暂停/恢复/取消、项目并发限制和 Worker 协调器。选择以不可变 Revision 为范围。 | 仅 Workflow 类型可准备和派发。并发度为 1–2，项目容量为 2，且仅 Fixture 环境开放。子任务漏选未完成依赖时直接拒绝，缺少易读的依赖规划界面。 | 扩展现有批次合同支持 Agent Run。单任务也走仅含一个 Item 的相同调度路径。 |
| Text | Agent 支持 Markdown 回复、Artifact 和画布文本输出。PP-04 模拟 Provider 已验证任务正文回读。 | Artifact 没有接入 Workflow Output 对应的任务级选择、固定及下游外键。PP-04 的 approvedOutputs 是 Draft JSON 条目，不能替代追加的成果审查记录。 | 统一候选输出引用。正文仍由有权限校验的 Artifact / Agent Message 回读，并固定 Run 和消息身份。 |
| Image | TokenBox 图片生成可写入画布并保存 Material。模型调用及工具调用有 Invocation。 | Production Task 图片结果没有进入通用成果选择合同。图片费用、派发次数和候选批准关系未纳入任务级预算。 | 适配现有 Canvas / Material / AssetVersion 候选，固定来源 Run 和 MaterialVersion。 |
| Skill | 已有三个 Asset Skill、输入校验、AssetVersion 来源、权限检查和专用 Asset Worker。Runner 可调用 Skill。 | Skill 结果和 Workflow Output 在任务归属与候选读取方面没有统一记录。未固定的资产版本无法作为稳定输入。 | 任务上下文固定源 AssetVersion。Skill 返回真实 Material / AssetVersion，再进入通用成果审查合同。 |
| 人工成果确认 | 有人工任务完成表。Workflow 候选使用追加 Selection Revision 选择 primary / alternative，并检查 Output 与 Material 可用性。依赖查询认可人工完成和成功 Workflow。 | Workflow 成果选择与 Agent Artifact / Image 分离。旧的人工完成可独立记状态，不一定关联具体成果。PP-04 UI 另写 Draft JSON 确认关系。 | 使用带具体 output 引用的追加审查决议作为生产完成依据。兼容旧人工任务确认记录。 |
| 依赖与自动推进 | 计划 DAG 校验、Workflow Batch 的 ready/waiting/blocked 派发和依赖成功查询已实现。 | Production Batch 状态基于 Workflow Execution 与人工完成。Agent 任务不能进入同一依赖查询。 | 调度器只查询统一任务尝试与确认事实。未被授权选中的未完成前置任务保持等待。 |
| 执行授权 | 有 production-plan.write、agent.execute、workflow.execute、asset.write 等权限。单次执行和批次均有幂等与会话/权限检查。 | 批次授权仅覆盖 Workflow。范围预览和费用确认不完整。 | 预览任务、依赖范围、能力、并发和预算，用户确认后记录授权快照。 |
| 费用 | Invocation 按模型保存 Token Usage。Trace 显示已知 Token 总量及未记录调用数。未知费用和 Provider outcome_unknown 可保留。 | 没有统一模型费率、汇率或可用报价合同。Workflow Fixture 的 cost=0 只对零费用测试成立，Token 数不能直接换成货币金额。 | 有受版本控制的可信费率时展示估算和上限；否则显示金额未知，通过 Token、图片数、Attempt 上限及逐次确认控制调用。 |
| 暂停、继续、取消、重试 | Agent Job 有 pause/resume/cancel，并根据 Invocation 安全状态判断能否恢复。纯文本可重执行或续写。Workflow Batch 支持控制。Lease 失效写入 outcome_unknown。 | Batch 与 Agent Run 使用不同操作界面。PP-04 的任务详情没有完整生命周期交互。未知结果不可安全重派。 | Batch 控制派发范围，单个 Agent/Workflow Run 继续使用自身安全恢复策略。未知结果不自动重试。重试创建新 Attempt 并保留旧记录。 |
| Trace 与历史 | Trace 查询 Invocation、模型名、用量、请求状态和工具。Production Task Runs、Workflow Results 有历史。 | PP-04 Agent Production Task 尚未成为任务执行关联的一等记录，Task UI 不聚合 Agent 与 Workflow 历史。 | 每次 Attempt 链接 taskRunId、Invocation、Trace、Revision、Batch 和输出。沿用现有 Trace Viewer。 |
| PP-04 | 三个提交在本地分支，乐观折叠、布局、拆解按钮和 Text Artifact 单任务模拟验收有报告。 | 未进入 main。尚未验证 Image、Skill、Workflow 统一接入。批次仍为 Fixture-only。 | 将 PP-04 分支作为 V1.1 集成底座，按本方案补齐通用执行记录和回归。 |

## 模块边界

Production Plan Revision 是执行契约来源。Production Batch 是用户确认的范围和运行控制对象。Production Task Attempt 关联计划 Revision 及现有 Agent TaskRun 或 Workflow Execution。Agent Runner 与 Workflow Runtime 继续管理各自步骤、工具、Worker 和恢复。成果表只存产物来源与审查关系，不复制 Artifact 正文或媒体二进制。Stage 状态从该修订下各 Task 的 Attempt 与审批事实派生。

数据流为：Production Plan UI → 任务选择与授权 → Production Batch → 依赖调度 → Agent Run/Runner 或 Workflow Runtime → Invocation/Workflow Output → 通用任务成果引用 → 人工审查与版本固定 → 依赖重新计算。Asset/Material/AssetVersion 继续保存实际媒体。Agent 与 Workflow Trace 继续进入现有 Trace Viewer。

## 最小数据模型扩展

现有 production_task_executions 包含计划版本、task_run_id、Workflow execution id 和发起人，但以 Workflow Execution 为主键并要求 Workflow 定义版本，无法表示普通 Agent Run。先盘点该表所有外键、查询、视图与测试，再选择以下兼容方案之一：

1. 演进现有关联表。以 task_run_id 作为必需 Attempt 锚点，Workflow Execution 和 Workflow Revision 改为可空引用，新增明确通道与可选 batch_id。按通道约束关联列。将所有 Workflow-only 查询改为条件连接。
2. 若放宽原表约束影响过广，新增 Agent Attempt 关联表，连接现有 Production Task、Agent TaskRun 和 Production Batch。仍复用原调度器、执行器和成果体系，不建设第二个任务系统。

成果选择表目前外键到 workflow_output_slots。应扩展通用来源引用，支持 Workflow Output、Agent Artifact/Message、Canvas Object、AssetVersion 和 Material。每个结果都验证项目和任务 Run 归属。审查记录追加保存 Attempt、具体输出、primary/alternative、审查人、决议时间与理由。重试和替换不能删除旧记录。

Batch Item 保存冻结的 Task 内容、Revision、能力配置、依赖输入版本与预算上限。执行中不从可变草稿覆盖输入。所有新增状态由现有 Job、Invocation、Workflow 和成果审核事实派生。

## 单任务、多任务与阶段调度

1. 用户在已发布 Revision 下选择一个 Task、多项 Task 或 Stage。Stage 快选在发送前变成显式 taskId 列表。
2. 预检返回所选任务和依赖闭包。系统不悄悄派发未选任务。用户可选择“包含未完成的必需前置任务”，确认新增任务后再启动。
3. 未包含且未完成的依赖显示等待原因。失败或不可达的依赖显示阻塞。匹配该修订的已确认成果或人工完成记录才算满足。
4. 只有依赖满足、能力可用、资产版本可读、授权有效的任务进入就绪态。
5. 独立就绪任务按授权的并发上限并发。Workflow 引用保持既定 Workflow Runtime，Agent 任务由 Runner 选择已注册的文本、图像、Skill 工具。
6. 单任务、多选、阶段快选都走 Production Batch/Coordinator。单任务是仅有一个 Item 的批次，仍使用相同授权、幂等、审计、容量和预算检查。
7. 批次初期默认并发 1，预检通过后可选择 1–2。Agent 与 Workflow 统一占用该容量。没有性能测量前不提高现有上限。

## 审查、人工确认与自动推进

- Run 成功只代表执行完成。必须有经校验的实际成果才进入待确认或自动确认。
- 用户确认时选择具体候选，确认决议关联产物 ID、Attempt 和 plan revision，并写入 primary/alternative。图片展示缩略图，Text Artifact 提供预览和阅读，Skill/Workflow 展示真实 AssetVersion/Output 来源。
- 拒绝候选时保存理由。新候选创建新 Attempt，已确认版本仍可回看。
- 下游任务等待前置任务已确认的结果或明确人工完成记录。任务待确认期间不满足依赖。
- 需要主观评估的策划、角色美术、UI 设计和多候选默认人工确认。用户在批次预检中明确授权某类可机器验证的结果自动确认时，只有产物结构、文件、权限和预期输出合同均通过才能推进。确认事件记录执行发起人和授权快照。
- 自动推进不能扩大原选择范围。未选依赖保持等待，直到用户明确扩大授权范围。

## 执行生命周期、预算和恢复

生命周期：未发布 → 不可执行；已发布 → 等待依赖/阻塞/待确认授权；等待依赖 → 就绪 → 排队 → 执行中；执行中 → 待确认 → 已确认 → 下游就绪；获准自动确认的成功 Run 可直接进入已确认；执行中也可能进入失败、已取消或结果未知；拒绝候选后可复核或新建 Attempt。

- 暂停批次后不再派发新 Item。对活动 Run 请求现有安全暂停，并展示“暂停请求中”直到 Worker 确认安全点。
- 继续只恢复 Invocation 与 Runner Checkpoint 可证明安全的 Run，复用原 Run。
- 取消停止派发并向活动 Job 发出取消。已经发出的 Provider 调用仍可能产生费用。
- 重试仅用于终态失败或明确可重试错误。新 Attempt 保留原 Trace、Invocation 和已保存部分结果。outcome_unknown 不自动重派。
- 预算确认范围包含任务数、最大并发、Attempt 上限、输出 Token 上限和 Image 数量。只有可验证费率时显示货币预算，未知费用须明确显示并请求确认。达到上限后停止新调用，已派发调用继续准确记账。
- 每个模型、工具、Workflow 和图片调用保留原 Invocation/Execution ID、用量、错误与 Trace。Batch 汇总不能代替单次记录。

## UI/UX 实施方向

沿用 Production Plan V1 Industrial Creative 视觉、现有 shadcn/ui 对应组件和 PP-04 阶段布局。以 impeccable 的产品界面检查层级、可读性、键盘支持和窄屏操作，复用 Button、Disclosure、Dialog、ProductionResults、ProductionTaskRuns 和 Trace Viewer。

- Task 卡片展示状态、最近成果、执行记录和当前主要动作。
- 多选使用原生复选框语义与键盘焦点。选择条展示数量、依赖影响和实际可用能力。
- Stage 执行入口先预览任务数、依赖闭包、阻塞、并发和预算上限。
- 批次面板展示派发、运行、待确认任务数、预算状态和暂停/取消动作，刷新后服务端状态可恢复。
- Review 展示 Artifact 正文或图片、上游固定版本、计划修订和 Trace 入口。
- 错误区分权限、依赖、能力缺失、Provider 失败、存储失败和 outcome_unknown，并提供适当恢复动作。
- 桌面和窄屏验收关键操作、焦点反馈和滚动范围。

## 实施顺序

### PP-05：通用单任务 Attempt

- 将 PP-04 的 JSON TaskAttempt 改为显式 Production Task Attempt 关联，冻结 Agent Run 输入并校验正式 Revision。
- 逐类接通 Text Artifact、Canvas Text、Image Material、可用 Skill、已绑定 Workflow。
- 建立带权限校验的通用实际输出引用和读取入口。
- 单任务经单 Item 批次路径执行。能力缺失返回明确阻塞。

### PP-08：成果审查与依赖门控

- 统一各种产物的追加式确认、替换、拒绝和获准自动确认记录。
- 下游就绪查询识别通用审查记录及兼容的旧人工/Workflow 记录。
- 默认历史计划安全兼容，并验证历史候选与固定资产引用。

### PP-06 + PP-07：多选与 Stage 调度

- 扩展现有 Production Batch Coordinator 到 Agent Run 与正式可用的 Workflow Runtime。
- API 固定修订和 taskId 清单，UI 多选/Stage 快选显式展开范围。
- 实现依赖预览、可选的前置闭包纳入、受限并发和只派发已授权任务。
- 人工确认闸门与 PP-08 决议联动。

### PP-09 + PP-10：控制、恢复和生产历史

- Batch 暂停/继续/取消与 Agent Job 状态联动。重试新建 Attempt，安全继续复用旧 Run。
- 覆盖重复命令、Worker 崩溃、lease 过期、Checkpoint、outcome_unknown 与预算上限。
- Task、Stage、Batch 状态由服务端事实派生，Trace、Invocation、成果与费用用量在一个任务历史中可见。
- 完成 impeccable 桌面及窄屏检查和浏览器截图。

### PP-11：集成与正式发布

- 核对最新 main、PP-04 三提交、Production Plan V1 与其他在途改动。
- 迁移做向前兼容、旧数据校验、备份和回滚演练，不改写旧 Migration。
- 全仓测试区分通过、条件跳过、环境缺失和实际失败。
- P0/P1、重复派发、错误自动推进、数据不一致或未知结果重试均阻止发布。
- 使用隔离 Provider、Storage、Workflow fixtures。生产真实模型样例另行明确调用次数并由用户批准。
- 核查后台 Worker、API、代理和连接释放后再给出 Go/No-Go。

## 阶段依赖

PP-05 通用 Attempt 与结果适配 → PP-08 审查与依赖门控 → PP-06 多任务选择 → PP-07 Stage 调度 → PP-09 控制与恢复 → PP-10 进度/Trace/成本 → PP-11 集成发布。

PP-05 是 PP-06/07 的基础，PP-08 必须先于自动依赖推进。没有共享 Migration 的 UI 原型可并行。正式合并顺序遵循 Attempt → Review → Scheduler → Lifecycle/Projection → Release。

## 验收标准

| 阶段 | 验收 |
| --- | --- |
| PP-05 | Text Artifact、Canvas Text、Image Material、每类可用 Skill、固定 Workflow Revision 在隔离环境各执行一次。每次只有一个 Attempt，来源、Actor、计划修订、Invocation 和 Trace 可关联。能力不可用时阻塞且无伪成果。 |
| PP-08 | 人工确认一个具体输出后，下游可就绪。未确认、拒绝或替换中的旧成果不能触发下游。自动确认仅限预览中明确授权且通过机器校验的类型。刷新后历史决议可恢复。 |
| PP-06 | 单任务和多选使用同一 Batch API。重复请求不重复派发。跨版本、无权限、无效 ID 请求拒绝。遗漏的未完成依赖不被偷偷派发，并准确解释阻塞原因。并发数不超上限。 |
| PP-07 | Stage 快选等价为明确 taskId 集合。按 DAG 就绪推进。跨阶段依赖不越过审批。画布视觉排列不构成执行依赖。 |
| PP-09 | 可控时钟、模拟 Provider 和故障 Worker 验证暂停/继续/取消、失败重试、新 Attempt、Checkpoint 恢复、lease 过期及结果未知。无重复派发、Invocation 或费用误报。 |
| PP-10 | Task/Stage/Batch 数量和服务端事实一致。Token 显示已记录和缺失调用数。费率未知时不显示零金额。能访问对应 Trace、Artifact 和 AssetVersion。 |
| PP-11 | 全仓回归无新增 P0/P1。Production Plan 历史、旧人工完成、旧 Workflow Batch、Asset、Canvas、Workflow、Skill 和 Agent 对话通过。迁移与回滚、生产镜像 Worker 链路、受控灰度有证据，并签署 Go/No-Go。 |

## 正式开发前需要完成的代码级核对

1. 图片派发预算由 TokenBox Gateway 还是 FORGE AI 提供可验证报价。代码目前暴露模型配置状态与 Token Usage，没有持久化货币报价。
2. production_task_executions 的主键演进及引用它的所有 FK、SQL 和测试。再决定改原表还是增加 Attempt 关联表。
3. 三类 Asset Skill 各自的固定输入和实际输出合同。不能把“Skill succeeded”视为成果。
4. kind=workflow 是否始终绑定既有 Workflow Runtime。建议保持已发布引用，不暗中改换工具。若允许 Agent 选择其他能力，应在预检中展示执行路径并请求确认。
5. 最大并发、Token、Image 和 Attempt 默认上限需根据生产容量及费率核验，未经测量不提高当前 Workflow 容量 2。
