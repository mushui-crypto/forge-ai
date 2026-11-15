# P09｜Workflow 执行、状态与恢复

状态：设计提案。复用 P04.5 的 Workflow/Task/Run 契约和 P08.5 Server Agent Job 原语，不代表 Server Workflow Scheduler 已上线。

## 当前状态实体

- `WorkflowExecution.status`: `pending | running | paused | awaiting_review | needs_revision | succeeded | failed | cancelled`。
- `WorkflowNodeRun.status`: `pending | running | awaiting_review | succeeded | failed | cancelled`；有 attempts、refs、error。
- `TaskRun.status`: `pending | planning | awaiting_approval | running | paused | succeeded | failed | cancelled`，有步骤、日志、快照和 ArtifactRef。
- Server `server_agent_jobs.state`: `queued | running | paused | completed | failed | cancelled | outcome_unknown`。它是 Agent worker 的 operational queue，不要拿它代替以上 domain statuses。
- TokenBox Invocation: `pending | succeeded | failed | outcome_unknown`；外部请求超时/提交不确定时不得自动重放。

P09 不再创造重复 `NodeRun` 或给状态改名。UI 文案可以将 `awaiting_review` 呈现为“等待审核”，但 serialized domain enum 不映射成另一个存储状态。待确认是否增加 `WorkflowExecution.queued`；当前 `pending` + durable job/operation 可表达排队意图，需通过现有状态规则验证。

## 执行命令流程

1. 解析目标：`all`、target node ID 或目标集合。
2. 读取指定 Definition revision；解析 Node Registry executor/capability。
3. 校验端口、参数、Project authorization、固定 AssetVersion 和输入 refs；缺少依赖的单节点任务提前拒绝。
4. 对 target nodes 计算祖先闭包（仅 data/dependency），做拓扑排序；reference links 不触发节点执行。
5. 创建唯一 TaskRun（如调用已有 Agent Task）；创建 `WorkflowExecution`/全部 scoped NodeRuns，并写 Definition/context/input version 快照。使用 idempotency key + payload hash。
6. Server 在 PG 事务里保存 Execution snapshot、Run links 与 durable queue command/outbox；Worker lease/heartbeat 后执行一个 NodeRun。外部 Provider call 前持久化 Invocation；结果 commit 时写 Material/AssetVersion + Invocation + NodeRun/TaskRun outputs，通过可恢复 operation 处理跨聚合提交。
7. `manual-approval` 创建/关联 ReviewRecord，将 node/execution/task 转到既有等待状态；approve 后只恢复剩余依赖闭包，reject/request changes 走已有语义。
8. 每个状态切换使用 expected revision/status、operation journal 与幂等键；最终由现有 Service 收束 Execution 和 TaskRun。

### 执行范围

`executeAll` = Definition 中所有可执行节点；`executeNode(nodeId)` = 只允许节点自身所需 inputs 都有固定值时执行；`executeWithDependencies(nodeId)` = 执行祖先闭包 + target。执行 adapter 必须返回 chosen node IDs 供 UI/audit 展示。不能以 React state 或“从第一个开始循环”实现范围语义。

## 运行快照

每个 `WorkflowExecution.definitionSnapshot` 目前已经保存整个 `WorkflowDefinition`，contextSnapshot 保存 Project、Context、Specification、Asset/Version。P09 v2 应在这既有快照内保存 schema/Registry version、所选目标集合、闭包/拓扑计划、resolved model ID 和**固定输入 AssetVersion ID**。不存 token/key。变更 Registry 后旧 Run 可用原快照读取；若无法执行则明确 mark blocked/error，不重新解释历史结果。

## Job、幂等与恢复边界

P08.5 migration `011_agent_runtime.sql` 的 Agent Job lease/heartbeat/append-only events、P08 outcome_unknown 语义仅能复用其技术模式，不直接把 Agent Job 数据当 Workflow Run。P09-B 应新增同一 Runtime 边界中的 Workflow job 类型/调度通路（决定复用 queue table 或统一 durable command 后 ADR），由 one-process worker 在现状约束下提供可测恢复；生产横向多实例仍需部署审查。不得重复实现 Agent 现有 lease/TokenBox executor。

| 故障 | 期望处理 |
|---|---|
| Provider 明确失败/限流 | Invocation failed，NodeRun failed；按策略人工 retry 新 attempt，保留原 attempt。 |
| Provider 超时/断网，结果未知 | Invocation outcome_unknown；保持输入快照；不自动再次付费调用。可查询供应商/人工判定后继续。 |
| Worker 进程中断 | lease 过期并恢复到安全 checkpoint；没有不确定外部副作用时可重领；对 pending Invocation 标 unknown。 |
| Node 输出与 NodeRun 提交之间崩溃 | 用 operation receipt/input hash 关联，恢复既有 Material/AssetVersion，不重复 append version。 |
| PG unavailable | 不向客户端假报 succeeded；同一 idempotency key 查询状态后重试。 |
| Asset storage 完成但 metadata commit 失败 | reuse P08.5-E upload/storage recovery record；保持 object key 可定位并可恢复/清理。 |
| 权限在执行中撤销 | 下一步副作用前重新判权；已完成产物保留 lineage；Run 转 failed/cancelled 并记录脱敏原因。 |
| Review 决策后续同步中断 | 复用 ReviewOperation/Journal recovery；服务端不重复决策或丢失任务状态。 |

## Server 工作边界

现有 Agent Runtime 是 durable runtime 的可复用来源，但目前只编排 Agent validated plan/tool sequence。多节点 Workflow 需要 Definition→schedule integration、NodeRun states、node executor registry、branch selection、approval handshake 和 Server API。它必须在 P09-B 建立一个 Workflow Service/Runtime 实现，不得前端驱动多步模型调用。

## R1-03｜关联与运行合同（Approved）

每个 WorkflowExecution 恰有一个 TaskRun；TaskRun 契约允许 0..N Execution，但 P09 首版一次独立 Workflow 命令创建专属 Task/TaskRun/Execution，避免不同流程终态互相覆盖。NodeRun 通过 Execution 继承 TaskRun，不再建子 TaskRun。NodeRun 可有多次安全执行尝试，通过不可变 Invocation 和 attempt operation 记录；attempts 仅计数。

不调用 Agent 的工具节点直接经同一 runtime 的 Tool executor 执行，不创建伪 Agent Plan。Agent Job 是操作队列；现有 server_agent_jobs 不能原样执行任意 Workflow。建议在同一 queue/worker 服务中追加 job kind=workflow 和 executionId，复用 lease/heartbeat/fencing/Invocation；现有 kind=agent 的 payload 与行为不变。一个 workflow job 对应 Execution；2026-11-11 B04 修订允许在 job 内按 DAG 有界并发执行 scoped NodeRuns（原决策为串行，修订记录见下文）；每个节点执行关联 executionId/nodeRunId/attempt 的 operation，而不是另建 Runtime。该队列扩展需要追加迁移与兼容测试，尚未实现。

| UI 状态 | Execution | NodeRun | TaskRun | job |
|---|---|---|---|---|
| Queued | pending | pending | pending | queued |
| Running | running | running/其他 pending | running | running |
| WaitingApproval | awaiting_review | awaiting_review | awaiting_approval | paused（reason=approval） |
| Completed | succeeded | 所选节点 succeeded | succeeded | completed |
| Failed | failed | 失败节点 failed，未执行节点 cancelled | failed | failed |
| Cancelled | cancelled | 未终结节点 cancelled | cancelled | cancelled |
| 外部结果未知 | paused | running，附 recovery 阻断 | paused | outcome_unknown |

pending 加 job queued 表达排队，不新增 queued 领域枚举。纯工具和已完成节点结果保持不变。终态 failed/cancelled 不回到 running；用户 retry 创建新 TaskRun + Execution，以原 snapshot 和显式选择的可复用成功版本启动，保留原 run。安全未发送重试/本地提交恢复在原 run、原 operation 继续。部分产物允许保留，但不引入 partial_success：任何所选节点失败，整体 failed。Condition 的跳过语义不在既有 node enum 中，P09-B 禁止执行 Condition，后续专门评审 skipped/join 规则。

快照：definitionSnapshot 只存 Definition；execution 专属 executionPlan 扩展保存 scope、selectedNodeIds、registry manifest digest、resolvedInputs（固定版本）、resolvedModels（provider/model ID、已确认模型版本或 null、公开参数）、context 与执行 adapter 版本。不将运行范围写回可复用 Definition。该扩展须经 ADR 批准并由 Repository 校验不可变。

启动 key scope=(project,actor,command,key)，hash 包含 definitionId/revision/scope/inputs/model config；同 key 同 hash 返回原 Execution，异 hash 409。Node operation key=(execution,nodeRun,attempt)，资产写入 key 派生 output slot。Provider 支持幂等时才传供应商 key；本地 key 不能保证供应商 exactly-once。

| 外部调用阶段 | 恢复规则 |
|---|---|
| 确认未发送 | 原 attempt 可安全重试，先持久化 dispatch intent |
| 已发送/不能证明未发送，结果未知 | outcome_unknown，禁止自动调用；查询供应商或人工处理；无查询能力则保持阻断 |
| 成功且结果已暂存，PG 提交失败 | 按 operation ID/checksum 恢复同一 Material/Version/Invocation，不再次调用模型 |
| 成功但响应丢失且未暂存 | 按未知结果处理，不推断成功或自动重试 |

Worker lease 失效后新 owner 递增 fencing token，旧 owner 不能提交状态；外部调用不能被数据库事务回滚。Object Storage 失败保留已获得响应和 staging recovery；若不可恢复仍保留失败证据。API timeout 查询同 key 收据再重试；PG 原子事务回滚无需重新生成。审批等待释放 lease，决策事务/恢复操作同步 Review、NodeRun、Execution、TaskRun 并重新入队，所有继续动作重新授权。


## P09-B02 实际落地边界

截至 2026-11-11，PG 已保存 Workflow execution immutable snapshot、独立 `server_workflow_jobs` 与 append-only events；创建事务、项目成员校验、项目+actor 幂等、hash 冲突、fenced lease 和过期恢复已实现，细节及限制见 [B02 实施记录](b02-implementation.md)。这只交付 durable persistence/queue primitive，不意味着本设计前述的 schedule/节点执行/审批闭环已经上线。先持久化 dispatch intent 的过期 job 转 `outcome_unknown`，安全 checkpoint 才自动重排。

## B03 实施状态（2026-11-11）

执行控制 API 已实现，见 [b03-implementation.md](b03-implementation.md)。排队态取消会原子终结 Execution/NodeRun/TaskRun/Job；运行态只记录持久取消请求，等待 Worker 安全检查点或过期 lease recovery。当前没有调度器与真实节点执行器；生产 Registry 节点均不可执行。终态 retry 的设计仍要求创建新 TaskRun/Execution，但 API 当前安全拒绝，不复活旧执行。

## B04 已批准修订（2026-11-11）

产品负责人批准：一个 WorkflowExecution 对应一个 Workflow Job；内部按 data/dependency 前置条件有界并发，reference 不参与。并发上限可配置，每个 NodeRun 独立记录 attempt、执行器版本、输入输出和恢复证据，共享不可变快照及 job lease/fencing。取消或失败停止启动新节点并收束运行中节点，不创建逐节点 job。

原 R1-03 串行约束保留于本修订记录；修改原因是 B04 并行 DAG 验收需求。影响仅限服务端 Workflow 调度，不改变领域状态枚举、Agent Job 或 Local Runtime。

原“不创建伪 Agent Plan”明确为不伪称 Agent 规划、不创建 Agent Job。允许新建空步骤 Workflow Compatibility Plan 以满足现有 planId/planSnapshot，Task.source.workflowExecutionId 关联执行，TaskRun 日志明确兼容来源；它不参与 DAG 或 LLM Planning。历史记录不改写。解除非 Agent TaskRun 对 AgentPlan 的强制依赖列为后续技术债。
