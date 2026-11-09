# P08 ADR：Agent Runtime 的冻结契约外扩展

日期：2026-11-09  
状态：**已批准（2026-11-09）；按增量兼容方案实施**

## 决策背景

P08 需要保存模型生成的详细计划、区分 Mock 与真实 LLM Run、记录工具/模型调用并支持刷新恢复。当前正式 Service Graph 的冻结 `AgentPlan` 仅保存 `{id,title}` 步骤；冻结 `TaskRun` 保存步骤标题、状态和文本日志，没有执行模式、计划参数、模型调用或工具调用字段。不能把 JSON、参数或凭据塞入日志来规避这一缺口。

现有实现证据：

- [AgentService](../../src/services/agent/agent-service.ts) 注入的类型为 `MockAdapter`；`createPlan` 同步构造 mock 标题，`execute` 创建 Mock 素材。
- [MockAdapter](../../src/services/shared.ts) 只支持 mock 规划和 mock 执行；[TokenBox ProviderAdapter](../../src/ai/tokenbox-adapter.ts) 独立提供 structured/stream/image，Service Graph 尚未接线。
- [TaskRun / AgentPlan 契约](./cross-phase-integration/09-final-domain-contract.md) 已冻结。该契约明确把 `ToolInvocation` / `ModelInvocation` 作为未来扩展，要求关联 `projectId/taskRunId` 和状态、版本、输入输出引用、时间/错误；模型另含 Provider、Model、用量和重试信息。
- IndexedDB 当前为 v4，正式 `tasks` store 内嵌 Task、AgentPlan 和 TaskRun。P07 Gateway 当前只保留进程内最近 100 条成功 usage，不具备 P08 所需的持久失败记录或 TaskRun 关联。
- [刷新恢复 Hook](../../src/agent/useFormalAgentTasks.ts) 会对任何 `running` TaskRun 自动再次调用 Mock `executePlan`；接入真实运行前必须改为检查运行模式和持久进度，禁止刷新时自动重放不确定的模型请求。

## 提议（最小、增量）

1. 保留所有冻结 Task、AgentPlan、TaskRun 字段、ID、状态和 D1–I1 命令语义；只新增版本化扩展记录，不回写历史任务，不迁移 localStorage，不替换 Mock Runtime。
2. 将 IndexedDB 升至 v5，仅追加三个 object store：
   - `agent_plan_details`：按 Project / Task / plan revision 关联结构化、已校验的 Plan（goal、step、tool、validated input、dependencies、expected output、completion criteria、schema version）。完整详情不可缺失或与正式 AgentPlan revision 不匹配时，禁止确认/执行。
   - `agent_run_details`：以 TaskRun ID 为 key，保存 `runtimeMode: mock | tokenbox`、不可变的详细计划快照和扩展版本；TaskRun 原状态仍唯一权威，不重复存储 Run 状态。
   - `agent_invocations`：保存 `model | tool` 联合记录，含本地 Invocation ID、Project/Task/TaskRun 关联、状态、时间、错误、输入/输出引用；Model 额外含 Provider、Model、Gateway Request ID、可选 Provider Invocation ID、仅供应商返回的 Usage；Tool 含 Registry 名称/版本、已校验参数和结果引用。
3. v5 只增加 store 与索引，不复制、重写或删除旧数据；版本升级需有 v4→v5 IndexedDB 兼容测试、升级前可恢复备份、blocked/失败时保留原 v4 数据的明确处理。较旧标签页按现有 blocked 升级策略提示关闭后再试。
4. 新增专用 `AgentRuntime` / Invocation repository/service，写操作沿用现有项目锁、WriteGuard、ID 分配、Operation Journal/收据和项目隔离；所有扩展 DTO 独立版本化。每个开始/完成/失败状态更新幂等。模型请求开始前写入 pending；刷新发现 pending 但没有完成回执时标记为 outcome unknown，不自动重放，以免重复计费。
5. 保留现有 Mock Adapter 与 UI 默认行为；显式选择 `mock` 或 `tokenbox`，真实 Provider 不可用时 fail closed，不静默降级 Mock。真实路径复用 P07 `ProviderAdapter.structured`，不启用未验证的原生 Provider tool calling。
6. 增加统一 Tool Registry：Project Context / Canvas / Asset 查询和 Canvas Object / Asset Specification 创建。执行前验证 JSON Schema、参数、Project ID、TaskRun 快照和权限；模型生成参数不直接送给 Service。写工具仅使用幂等 create/update 路由；本阶段不注册删除/覆盖工具。每次工具执行前记录 Invocation，执行后保存脱敏参数、结果引用或错误。
7. 用受限循环执行：计划先由用户通过既有 `TaskService.confirmPlan` 确认；每轮只允许 Registry 中的已校验工具；按现有 TaskService 状态写步骤。每个步骤边界重新读取 TaskRun，pause/cancel 后不再请求模型/调用工具。工具仅对明确的临时、幂等错误允许一次有限重试；模型请求不自动重试，失败后按现有新建 TaskRun 的显式重试语义处理。
8. 不实现后台 Worker。运行仅在前台页面存活时推进；刷新后读取正式 TaskRun 与扩展记录并提供安全恢复操作。Workflow 仅用于多步骤依赖或审批，保持现有 WorkflowExecution → TaskRun 关联和审核状态同步。

## 不在本提议中的内容

不修改冻结的 `09-final-domain-contract.md` 语义；不删除或重置现有 TaskRun、Task 或资产数据；不改变 D1–I1 状态转换；不增加服务端持久化、后台 Worker、Video/3D 或 P09 能力。新 store 只提供兼容扩展，不让 Agent Runtime 绕过 Service/Repository。

## 验收计划

- 新旧 IDB 版本/数据保留、扩展记录 schema 校验、项目越权拒绝、幂等记录和 pending recovery 单元测试。
- Mock Runtime 回归及真实 Adapter 明确区分；真实 LLM 只跑最小核心流程，不自动重试、不自动执行不确定状态。
- 浏览器覆盖：计划确认、至少两个工具、Agent→Workflow→审批暂停/通过、暂停/继续/取消、刷新恢复、项目隔离、失败后数据不变。
- 执行 `npm test`、`npm run test`、typecheck、lint、build，并保留真实 Gateway Request ID / 返回 usage；费用只记供应商实际返回或可验证账单数据。

## 批准记录

产品批准 v5 追加 `agent_plan_details`、`agent_run_details`、`agent_invocations` 三个 IndexedDB store，并按本 ADR 建立 AgentRuntime/ToolRegistry 与适配层。批准后实施；冻结契约保持不变。

## 增补决议：AgentRuntime Journal 收据识别（2026-11-10）

产品批准最小增量：保留现有三个 store 与冻结 Task/TaskRun 契约；AgentRuntime 的扩展记录写入时，同一 `command_receipts` 事务写入其类型化权威收据。现有 Operation Journal 仅增加对该 AgentRuntime receipt key/project/operation/payload hash 的验证，并在恢复中识别已提交回执、向前完成 Journal。不得宣称跨 Repository 原子事务，不新增 Store。

实现记录：`agent-runtime-repository.ts` 在同一 IndexedDB 事务更新扩展记录与 command receipt；`operation-journal.ts` 校验 AgentRuntime receipt；`operation-recovery-service.ts` 可识别并恢复。P08 服务测试覆盖 receipt 持久化后的注入中断及恢复。
