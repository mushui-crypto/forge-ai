# Agent Runtime 服务端迁移

## 当前能力与边界

**当前已有能力（P08 工作区，未提交）**：Agent Service 能生成/验证结构化计划，保留 `mock | tokenbox` runtime mode，要求用户确认计划后开 Run；受限 Tool Registry 提供项目上下文、Canvas/Asset 查询及文本对象/资产规格创建。TaskRun 经 TaskService 写状态；Invocation 有 pending/succeeded/failed/outcome_unknown、Provider requestId/usage；刷新不确定调用不自动重放。AgentRuntime receipt 与 Journal 在 IndexedDB 同事务提交。TokenBox ProviderAdapter 和现有 Gateway 已实现结构化请求。

这些能力说明 P08 已提供迁移的领域语义；**它们不构成云端能力**：浏览器当前持有 Runtime loop、IndexedDB 和恢复 Hook；Gateway usage 列表仅在进程内，API 没有用户认证、持久作业或持久化 Repository。P08 中 `outcome_unknown`/恢复原则、工具白名单与计划确认应直接复用，不要重写相同功能。

## 服务端执行边界

1. 浏览器提交意图/选择上下文引用，服务端依据登录身份和 Project 权限读取项目、Canvas、资产版本与 Workflow definition，构造不可变 `ExecutionContextSnapshot`；忽略/拒绝客户端伪造的快照或 actorId。
2. AgentService 产出 Plan Detail，校验结构与允许工具，Task/Plan 进入 `awaiting_confirmation`。页面确认具体 plan revision 后，服务端创建 TaskRun 与持久 Job，返回 run ID。规划与执行仍是分离命令。
3. Job Manager 在单体 API 内启动 worker loop；Job 记录 project/task/run、状态、attempt、lease owner/expiry、heartbeat、cancel/pause flags、next step 和 revision。先在 Postgres jobs/outbox 表实现，按吞吐/隔离/扩展需求再评估 Redis 和独立 Worker。
4. 每个步骤开始前，重读 TaskRun/Job、验证租约、暂停/取消、workflow 审批状态和工具依赖；先持久化 Invocation pending，再执行工具或发起 Provider 请求。结束后以条件更新记录 Invocation 与 TaskRun step，步骤边界是可恢复检查点。
5. API 进程退出后，过期租约可被另一个 worker 领取。只恢复未启动外部副作用的步骤；外部请求 pending 且无最终回执时标记 `outcome_unknown` 并停住。不得自动重发可能收费的模型请求或非幂等工具。
6. 浏览器关闭仅断开事件通道；Job 独立于 HTTP 连接继续运行。UI 重开按权限读取最新 Task/TaskRun/Workflow/Review/Invocation snapshot，再订阅 SSE 或轮询。用户取消/暂停命令写入持久状态，worker 在步骤边界响应。

## Tool Registry 与权限

**当前已有能力**：P08 Registry 使用固定工具名、精确字段校验和 project-scoped Service；写工具当前 create-only，并通过领域 Service 和幂等键提交。

**架构建议**：将 Registry 定义在服务端，工具参数 schema 版本化并执行严格解析；调用输入从模型输出作为不可信数据。每次执行注入从认证 session 得出的 `actorId`、授权后的 `projectId`、task/run、Invocation ID 与 idempotency key。先做项目权限检查，再做目标资源同项目校验，再调用领域 Service。Tool Registry 不直接访问 SQL、S3 或供应商 API。默认不暴露删除、覆盖、任意 URL、代码执行、文件系统与通用 HTTP 工具。

错误拒绝要持久记录为 Tool Invocation failed；参数/越权检查不得把秘密数据放回模型错误上下文。工具结果最小化且脱敏；过大的二进制用 Material/Asset 引用表达，不进 prompt。

## Workflow / Review 协作

Workflow 是需要多步骤依赖、确定性节点或审批时才关联 TaskRun；不把 Agent Tool loop 另造一套 Workflow Engine。WorkflowExecution 固定 definition revision 和 context snapshot。到 Review 节点时由 ReviewService 创建 Review 并将 TaskRun/Workflow 置于现有等待审批语义；用户决策持久化后，Job Manager 才放行下游步骤。拒绝/修改按现有状态机和用户显式确认处理。

服务端数据库事务内完成关联记录和 Receipt；外部素材输出先完成 S3 校验/登记，再执行领域提交。取消/恢复不能绕过审核状态，不允许 Agent 模型自行批准。

## Journal、调用追踪与浏览器关闭

- 业务命令沿用 Journal/Receipt 的 operationId、idempotencyKey、payloadHash。Postgres 同事务 receipt 可恢复 DB 提交已发生而进程未回包的命令。
- TaskRun 是执行状态的领域权威；Job 行只管理租约/排队元数据，不复制 TaskRun 状态机。Job 与 TaskRun 用 run ID 关联。
- 每次 LLM 计划、下一步选择或其他 Model 调用都先落 pending Invocation，完成后记录供应商 requestId/model/usage/duration；工具也有 Invocation。只存脱敏后的字段或引用，提示词/上下文是否全文留存由产品决策。
- 在上游已接收但 worker 未记录响应的崩溃窗口，requestId 可能尚未知。记录 `outcome_unknown`、attempt 与开始时间；不能谎报 failed 或自动重试。Provider 若以后提供幂等请求键/查询接口，再通过能力声明调整策略。
- API 断线/重启不会取消已创建 Job；部署关闭时先停止接收新租约、允许宽限排空，剩余 lease 到期后恢复。首期可单机运行但数据库必须为 durable source。

## 分阶段实现

**架构建议**：B 阶段先实现持久 Task/TaskRun/Invocation 数据模型和 `JobRepository`，但不执行模型。D 阶段先启用服务端 Mock Runtime 并验证重启恢复，再接 TokenBox；使用 feature flag 仅用于受控启用，不让真实 Provider 故障静默降级 Mock。worker concurrency、每用户并发、超时、费用预算和保留周期在上线前需有产品/运维配置。

## 待产品决策

- 用户确认 Run 后，即使离开页面是否默认继续产生费用；是否提供暂停/预算限额/每日上限。
- 用户关闭浏览器后收到何种完成/失败通知。
- 原始提示词、上下文、模型输出、工具入参保留期限及谁能查看。
- 首期 token 预算和最大执行时间/步骤数；审批点是否由现有 Workflow 配置决定。
