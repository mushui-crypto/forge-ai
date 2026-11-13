# D2 首个真实 LLM Text 节点｜范围与实施准备

## Chrome 验收补齐｜2026-11-13

复用「魂契」已成功的同一 Run。原测试根据按钮文本计算屏幕坐标后未能展开 Attempt，现按节点 ID 定位控件，触发其展开操作并等待 `aria-expanded` 和 Attempt 内容。修正仅涉及验收脚本。可见 Chrome 验证 **5/5**，包括 Canvas Attempt 和 Output、认证 Invocation API 的模型与用量、已保存固定版本、真实下载、完整刷新恢复。Invocation 和用量通过 Chrome 打开的正式认证 API 响应核对。下载为 69 字节，与 Output、Material 及既有 SHA-256 相同。浏览器没有 POST，Invocation、版本、收据、Export 和 Execution 计数均一致。 [结果](d2-chrome-evidence/result.json) · [Attempt](d2-chrome-evidence/01-attempt.png) · [Invocation](d2-chrome-evidence/02-invocation.png) · [固定版本](d2-chrome-evidence/03-saved-version.png) · [下载](d2-chrome-evidence/04-fixed-download.png) · [刷新恢复](d2-chrome-evidence/05-after-reload.png)


## 真实模型验收｜2026-11-13

现有隔离库 `forge_ai_test` 已保留「魂契」Server 项目及 Notion 映射。Chrome 完成绑定与启动，服务端派发一次 `gpt-6.1-sol` 非流式请求。供应商返回输入 27、输出 79、总计 106 tokens。账单金额未核对。Chrome 的 Attempt 展开断言超时，随后使用正式认证 API 从同一个已提交 Run 完成显式 Promotion 和固定版本下载，未再次派发模型。结论为 **真实调用及 API 交付链路通过，Chrome 全程验收未完成**。下载为 69 UTF-8 字节，与原始 Output 和 Material 一致。 [映射](d2-soul-project-mapping.json) · [完整关联及摘要](d2-real-text-evidence-2026-11-13.json)


## 真实验收预检｜2026-11-13

用户授权核对通过后执行一次真实非流式调用，金额不设上限。本地服务端配置模型为 `gpt-6.1-sol`，凭据已配置，未发出上游请求。Notion 的[「魂契」](https://app.notion.com/p/411ac9046c55814ca49fc28cc88eb10b) 页面未提供 Server Project ID。当前配置的开发库连接被拒绝，现有隔离库只读查询未找到对应项目。Notion page ID 不能作为 Server Project ID。真实验收仍待确认使用既有 Server 项目或新建独立验收项目，并核对实际模型装配。

已补齐 Worker 租约过期时的未决调用标识。无可恢复输出的 Attempt 进入 `outcome_unknown` 时，同事务将关联的未决 D2 stub Invocation 标为 `outcome_unknown`，保留调用名额及关联标识，继续禁止自动重发。隔离 PG 验证了调用后失去 Worker、换主、零重复调用及零成功 LLM Output。D2 定向 9/9、Typecheck、变更文件 ESLint 和空白检查通过。真实模型尚未执行。


## 零计费实施结果

产品批准首版使用 `asset.text@1` → `ai.text.generate@1`，每 Run 最多一次非流式调用，保留 Simulation 和手动 Text Promotion。已在 test-only 组合中实施。正式 Server 仍无 D2 装配。

项目调用次数预算使用现有 PostgreSQL Invocation 持久记录，按项目事务串行预留，按 TaskRun 限制一次。当前为测试调用次数额度，金额计费和供应商对账待真实接入。记录关联 Execution、TaskRun、NodeRun、Attempt、Operation 和 stub request ID。暂存有效结果与 Invocation 完成同事务，换 Worker 可恢复发布。进程若在调用意图落盘后直接退出，未决 Invocation 可能保持 pending，Workflow 按 unknown 保护，计入额度且禁止重发。真实接入须完善这类记录的对账与终态标识。Stub 输出标记 Simulation，保留上游继承。没有新迁移。

用户补充真实验收目标为 Notion「魂契」，沿用此前提供的模型，金额不设上限。本轮没有解析远端项目映射或启用真实 Provider。调用次数、输入输出界限和重发限制独立于金额。真实执行前核对「魂契」到 Server Project ID 的映射、实际模型配置和一次真实执行授权。

D2 PostgreSQL 定向 7 个子场景及其父项通过，另一个 C03 API/PG 回归通过，合计 9/9。Typecheck 和变更文件 ESLint 通过。 [D2 测试](../../../scripts/p09-d2-text.test.mjs) · [测试装配](../../../server/src/modules/workflow-runtime/d2-text.ts)

以下为实施前设计及真实接入待办。


状态为 **Draft / Pending Product Confirmation**。C03 Development Acceptance 已关闭。既有 D2 规划允许受控真实 Workflow Executor，并要求真实 Invocation、模型版本、用量及恢复证据。已批准的顺序允许把 LLM Text 作为首个切片，尚未批准具体模型、额度或计费执行。现有目录已定义 `ai.text.generate@1`。无需创建新的 AI 节点类型。 [治理来源](governance-convergence.md#真实-ai-调用验收归属建议-gd-04) · [C03 最终验收](c03-final-development-review.md)

## 首版范围

一个 Server 侧已批准项目、一套服务端固定模型配置、每 Run 至多一个真实 LLM Text Attempt。预置有效 v2 Definition，Canvas 正式绑定后启动。文本非流式返回，提交普通 `text@1` Output。用户可显式执行 Text Promotion、固定 AssetVersion 和 E1-A 下载。保留项目权限、执行中必要审批、数据来源和 Simulation 继承。事后 Review / Approved 保持延期。模型覆盖、工具调用、多模型调度、批量、流式 UI、媒体、图内 save-asset 和通用计费平台在本切片之外。

| 现有能力 | 复用与最小改动 |
| --- | --- |
| Node Registry / Scheduler | 复用 `NodeExecutor`、冻结 binding、Job、lease、fencing 及取消信号。新增一个真实 Text Executor。API 预检和 Worker 通过同一服务端受控装配解析可执行 manifest，默认关闭。当前 Router 的 registry 注入仅限 test，正式组合需独立窄入口，保留 Fake 注入的 test 限制。使用新 registry revision，保持旧版本图及历史快照可读。 [目录](../../../src/infrastructure/repository/workflow-node-registry.ts#L52) · [Executor](../../../server/src/modules/workflow-runtime/executor.ts#L13) · [Router](../../../server/src/api/router.ts#L105) |
| Prompt 来源 | 冻结 `prompt:text@1` 为必填输入，当前 preflight 只认合法数据边或固定版本绑定，Scheduler 对后者赋的是版本 ID。推荐在同一测试图启用既有 `asset.text@1` 的纯文本值 Executor，经正式 data edge 供给 prompt。它无模型调用，复用既有类型和参数。待确认该 manifest 的权限与 Simulation 语义，确保纯合成验收输入与 Mock 来源标记区分。禁止把 version ID 当正文，禁止临时放宽必填端口。 [预检](../../../server/src/modules/workflow-runtime/api.ts#L79) · [输入解析](../../../server/src/modules/workflow-runtime/scheduler.ts#L106) |
| Provider / TokenBox | Server Agent Adapter 已有服务端配置、Fetch、超时、错误和 usage 解析。当前公开方法为结构化结果、结构化流及图片，缺普通非流式文本方法。加一个窄 `generateText` 接口，返回文本、provider、模型标识、请求 ID、用量及安全结果分类，复用 Adapter 内部传输原语。在组合入口选择 TokenBox 实现，Workflow 只依赖该接口。Agent Runner 无需换运行时。已移除的实验 HTTP Gateway 不重新开放。 [Adapter](../../../server/src/modules/agent-runtime/tokenbox-adapter.ts#L14) · [Agent 持久 Invocation](../../../server/src/modules/agent-runtime/runner.ts#L134) |
| Invocation / 预算 | Agent Invocation 和 PG Repository 可复用作持久记录候选。当前类型已有项目、Task/TaskRun、provider/model/request ID/usage，缺专用 Workflow Attempt 归属和原子费用预留。优先验证现有 Repository 能否通过确定性 ID 和受控事务满足并发与查账。Execution、NodeRun、Attempt、Operation 等 ID 可放入受控元数据，禁止在公共投影泄漏。若唯一约束或持久预留不能用既有存储保证，提交最小增量 schema 方案另审。 [Invocation 类型](../../../src/infrastructure/repository/agent-runtime-repository.ts#L12) |
| Output / 交付 | 复用 `stageInline`、Output Commit、恢复 owner、Promotion Receipt 和固定版本导出。D2 仅新增真实调用证据与暂存关联。合规且非空文本经既有类型、字节与安全校验后发布，单独的文本输出不自动创建版本。 [暂存与提交](../../../server/src/modules/workflow-runtime/state.ts#L100) · [C03 交付基线](c03-final-development-review.md) |

## 权限与计费执行

- 组合入口按环境及批准的项目 allowlist 开启，凭据仅从服务端配置读取。现有 Owner/Editor `workflow.execute`、active user/membership、Canvas/revision 与资源归属验证继续适用。规划文档中的 AI 节点还提及 `agent.execute`，当前 manifest 用 `workflow.execute`。现行角色允许集合一致，建议首版在收费派发点明确复核两项权限，保留 Provider 的项目能力门禁。排队后撤权拒绝 dispatch，调用发出后撤权仍禁止发布。 [目录说明](node-registry.md) · [权限](../../../server/src/modules/authorization/policy.ts)
- 冻结有效模型及额度策略的版本，Definition 的必填 model 仅接受服务端配置允许的值。保持 `modelOverrides` 关闭。运行时模型或额度版本与快照不一致时在派发前拒绝。只发送批准的 prompt 和固定服务端指令，限制请求字节、输入计费上界、输出 token、响应字节和总 deadline。Provider 不支持必需限制时保持关闭。项目并发、单次费用上界及测试总额度由产品确认。
- 短事务持久化唯一调用意图和额度预留，以 project + Execution + NodeRun + Attempt/Operation 为归属。复核 lease、权限、取消及剩余额度。同一 operation 的并发或重复派发只允许一个事务取得发送权。事务外发请求，避免持锁等待网络。单次验收授权可限制为一个持久调用名额，进程重启不会补发。项目允许的金额若依赖供应商配额，先确认该上限有效，按保守上界预留，不以请求字节估算冒充 token 账单。
- 记录安全 request ID、实际返回模型或配置模型的明确来源、开始/结束时间、受限错误分类、输入/输出/总 token。缺失 usage、实际费率或模型版本标为 unknown，绝不补零。费用记录区分预留、基于批准费率的估算与供应商确认金额，并绑定费率版本或对账依据。用量未知时保留预留直至对账。日志和通用投影仅放必要安全元数据，不记密钥、完整 Prompt 或上游响应体。

## 失败、取消与恢复

| 边界 | 处理 |
| --- | --- |
| 调用前无权限、超额度、取消、配置或输入错误 | 拒绝派发，零请求。未使用预留按规则释放，记录原因，无成功 Slot。 |
| 已确认的拒绝或明确失败 | 记录 Invocation 结果及可获得用量，无成功 Slot。首版对 429 也不自动重试。只有权威确认未计费才释放相应预留。 |
| 请求发出后超时、取消、连接丢失、5xx 或响应不可判定 | AbortSignal 停止本地等待，不能据此推断上游停止或未计费。标记 outcome_unknown，保留费用预留与请求标识，禁止换 Worker 后自动调用。若已拿到完整响应或确认计费，保留已知证据，取消/撤权后仍不发布 Output。 |
| 已收到有效响应，写入或提交确认丢失 | 同一短事务记录安全响应证据、用量和可恢复的 inline 暂存，或在取消/撤权时仅保留允许的计量证据。后续沿原 operation、原 Attempt token 与新 lease 校验恢复发布。提交确认丢失查既有 Batch/Receipt，零 Provider 重发。响应未能持久化的窗口按 unknown 处理。 |
| 需要重试 | 沿用现有 Run/Node Retry 安全门禁。用户确认的新付费请求须有新 Run、独立额度与授权。供应商端幂等或查询只有在有明确合同和验证后才可纳入，本设计不假定支持。 |

应将调用意图和额度预留接到现有 Workflow State 事务，结果持久化接到现有 inline stage 边界。Agent Runner 现有错误中的 retryable 只作传输分类参考，不能作为 Workflow 自动重发依据。此次未验证 TokenBox 的计费、幂等、模型支持和请求参数语义。实施前以所选配置及正式供应商资料核对。 [现有 Workflow 派发与提交](../../../server/src/modules/workflow-runtime/state.ts#L108) · [Scheduler](../../../server/src/modules/workflow-runtime/scheduler.ts#L129)

## 验收与实施顺序

1. 产品确认范围和约束。核对版本化 manifest、纯 Text source、服务端 model allowlist、Invocation 唯一性和项目额度事务。若预算快照或引用约束需要改变冻结契约，提交最小差异评审。风险集中在派发与计费的持久化窗口，优先验证这部分。
2. 以 stub Provider 完成 Adapter/Executor 及装配。使用隔离 PostgreSQL 测试无权限、额度不足、重复领取、取消/撤权、超时、429、未知结果及提交确认丢失。用调用计数证明没有额外请求，用 DB 核对无成功 Slot、预留和安全日志。Fake 成功仅计工程覆盖。
3. 通过 C03 现有 Canvas、Promotion 和 E1-A 工程链路做定向回归，确认固定版本、Simulation 继承、来源和字节校验。提供可审查的单次真实测试计划。待独立授权后，在隔离项目以合成短 prompt 运行一次批准模型。真实请求 ID、模型、usage 与费用来源须和 Run/TaskRun/Attempt/Invocation/Slot 对上。下载固定版本 UTF-8，校验字节、SHA-256 及刷新后的同一关系。记录实际费用或未知原因，并分别标明真实调用和交付结论。真实 AI 验收和生产发布继续独立。

待产品确认的三项决策：

1. 冻结 `ai.text.generate@1` + 既有纯文本源、非流式、单节点调用、事后 Text Promotion 的开发范围，并明确纯文本源的 Simulation 语义。
2. 选择首个服务端模型、获批项目/操作者、额度和费率来源、输入/输出上限及 deadline，确认无法判定时保留预留并停止重发。
3. 授权先实施零计费 stub/PG 验收。真实验收的模型、项目、最大一次请求及费用上限单独批准。

本轮只完成设计。C03、D1、G03、E1-A、C02-04B 开发保持 Accepted / Closed。E1-B / Review Deferred，P0-02 Open，生产发布 Blocked。
