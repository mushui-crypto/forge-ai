
# FORGE AI 领域、状态与 API/数据契约首轮盘点

**盘点日期：2026-11-28**
**范围：** 前后端核心业务概念、PostgreSQL 迁移模型、API 路由与响应契约、客户端状态与缓存、错误/重试、身份权限、事件与后台任务。
**方法：** 由真实调用方向下追踪至 Service、Repository、SQL、Worker 和返回 DTO；本文只新增盘点文档，不改变业务实现、配置或测试行为。

证据分为三类：

| 标记 | 含义 |
| --- | --- |
| **事实** | 当前源码、迁移或可重复测试直接验证。 |
| **推断** | 多个事实推导出的耦合、风险或候选权威。 |
| **待决策** | 产品或部署约束尚未冻结，本文不替代决策。 |

证据优先级：运行时代码/SQL/测试 > 当前路由/DTO > 阶段报告 > 历史提案。历史文档中的“目标、草案、待确认”不当作当前实现。

## 1. 当前边界与总览

**事实**

- 产品入口是 Server Mode；IndexedDB/Mock runtime 仅作为旧数据读取和回归适配器保留。见 [架构 README](../README.md) 的工作区入口和 P08.5 当前架构状态。
- API 入口为 [server/src/api/router.ts](../../../server/src/api/router.ts) 的 createApiHandler，业务路由集中在 [business-router.ts](../../../server/src/api/business-router.ts) 的 createBusinessApiHandler。请求先处理 session、CSRF、项目作用域，再进入 Service/Repository。
- migration 001 建立 Project、Context、GameSpecification、Canvas、Asset/Version、Task/Plan/TaskRun、Workflow、Review、Export、Material、Journal/Receipt；004–050 增加身份、成员、对象存储、Agent Job、Workflow Job/Output、Conversation、Production Plan/Batch 和派生物。
- [ServerModeService](../../../server/src/modules/server-mode/service.ts#L27-L35) 以 PostgresRepositorySet 为端口，负责 Project、Canvas、Asset、Task、Workflow、Review、Export 业务命令；身份和授权留在 API 层。
- Agent 有独立的 server_agent_jobs 队列和 AgentJobQueue；Workflow 有 server_workflow_jobs、WorkflowPersistence 和 WorkflowScheduler。两者都操作 TaskRun/Invocation，但 operational job 不是领域 Run。
- API 响应统一为 data/error/meta.requestId；错误包含 code/message/retryable；[src/api/client.ts](../../../src/api/client.ts#L1-L119) 保留 status、requestId、retryable。

**推断**

当前已有“领域事实”和“运行操作状态”两层，但 TaskRun、WorkflowExecution、AgentJob、WorkflowJob 都被称为 run，调用者容易误把 aggregate state、execution snapshot、job lease、event history 混在一起。下一步应先建立状态映射和读模型，而不是移动文件或重写框架。

## 2. 领域概念与权威来源

| 概念 | 权威写入/读取路径 | 持久化与 API 证据 | 重复定义与耦合 | 结论 |
| --- | --- | --- | --- | --- |
| Identity / Session | IdentityService 写 identity_users、identity_sessions；router 设置 HttpOnly session + CSRF cookie | [router.ts](../../../server/src/api/router.ts#L90-L220)、[identity/service.ts](../../../server/src/modules/identity/service.ts)、migration 004 | 浏览器只有 cookie 状态；Worker 重新校验 session/membership | **事实：** Server DB 是身份权威。**待决策：** TTL/刷新策略。 |
| Membership / Role | MembershipService 写 project_memberships、邀请和 ownership transfer；AuthorizationService 每次项目请求重查 | [membership/service.ts](../../../server/src/modules/membership/service.ts)、[authorization/policy.ts](../../../server/src/modules/authorization/policy.ts)、migration 005 | ProjectScope.role、UI role 投影、policy enum 三处表示 | **推断：** role DTO 应由单一 schema 导出。 |
| Project / Context / GameSpecification | ServerModeService.updateProject 追加 Context revision，再更新 Project currentContextId | [service.ts](../../../server/src/modules/server-mode/service.ts#L37-L57)、migration 001、business-router project 分支 | Local ProjectProvider 仍以 localStorage 保存当前项目，且使用 local-user；Server 和 Local 不自动互读 | **事实：** Server Mode 是产品权威；Local 仅兼容。 |
| CanvasDocument / CanvasObject | ServerModeService.createCanvas/applyCanvas 经 Canvas Repository 写 PG；workflow binding/placement 在 API 事务中写 | [service.ts](../../../server/src/modules/server-mode/service.ts#L59-L110)、[ServerConnectionCanvas.tsx](../../../src/server-mode/ServerConnectionCanvas.tsx#L13-L35)、migration 001 | UI 选择、视口、撤销栈是 React 内存；DOM 装饰线不是持久化 Edge；Local IDB 与 Server PG 并行 | **推断：** 需分开领域对象、视图状态、Workflow graph。 |
| Asset / Specification / Version | ServerModeService.createAsset/appendAssetVersion/selectAssetVersion；Version 追加保留历史 | [service.ts](../../../server/src/modules/server-mode/service.ts#L161-L271)、[domain.ts](../../../src/infrastructure/repository/domain.ts#L10-L13)、migration 001 | Local src/assets/repository.ts 有独立 AssetStore 和迁移/回滚；Server Material/AssetVersion 又有 PG/S3 引用 | **事实：** Server Asset/Version/Material 是 Server Mode 权威；Local AssetStore 不应双写。 |
| Material / object storage | StorageService、upload session、orphan/recovery、MaterialDerivativeRunner | migrations 009、010、037；[storage/service.ts](../../../server/src/modules/storage/service.ts) | Local MaterialStorage 用 IndexedDB Blob；内部 forge-material URI 与签名 URL 语义不同 | **待决策：** 生产对象存储与派生 Worker 部署边界。 |
| Task / AgentPlan / TaskRun | createAgentTask + Agent runtime 创建/更新；AgentJobQueue 只排已确认 Run | [service.ts](../../../server/src/modules/server-mode/service.ts#L272-L303)、[runner.ts](../../../server/src/modules/agent-runtime/runner.ts#L134-L314)、migration 001 | Local TaskService 也定义 Task/Run/Plan；TaskStep 与 WorkflowNodeRun 都有 status/attempt/outputRefs；AgentJob status 与 TaskRun 同步 | **事实：** TaskRun 是用户可见 Agent 状态；AgentJob 是执行租约。 |
| AgentInvocation / ModelOperation | Runner 写 agent_invocations；未知结果为 outcome_unknown；migration 014 有 model operations | [runner.ts](../../../server/src/modules/agent-runtime/runner.ts#L177-L314)、migrations 011、014 | Invocation、model_operations、内存 usage/log 和 React hook 都可能记录 provider/model/usage | **待决策：** usage ledger 的唯一来源。 |
| WorkflowDefinition v1/v2 | ServerModeService.saveWorkflowDefinition + Workflow Repository 校验 revision/schema/registry；v1 读、v2 写 | [domain.ts](../../../src/infrastructure/repository/domain.ts#L44-L59)、[service.ts](../../../server/src/modules/server-mode/service.ts#L305-L329)、[p09-b01-contract.test.mjs](../../../scripts/p09-b01-contract.test.mjs) | Local WorkflowService 使用旧 nodes/edges；v2 parser/registry/manifest 又有 execution snapshot | **事实：** Definition 是 revision 化配置；v2 禁止旧 writer 降级覆盖。 |
| WorkflowExecution / NodeRun / Attempt / OutputSlot | WorkflowExecutionApi.create 固化 definition/context/plan snapshot；Scheduler 写 NodeRun/Attempt/OutputSlot | [workflow-runtime/api.ts](../../../server/src/modules/workflow-runtime/api.ts#L71-L100)、[scheduler.ts](../../../server/src/modules/workflow-runtime/scheduler.ts#L27-L116)、migrations 017、019、021 | Local WorkflowExecution 与 Server 并行；Execution.status、TaskRun.status、Job.state、NodeRun.status 四套状态；OutputCard/CanvasOutput 又是结果投影 | **事实：** Scheduler 只执行 persisted snapshot。**推断：** 这是首要治理状态簇。 |
| Review / ApprovalAction | Server 当前开放 Review 读路径；API create/decision 分支仍 unavailable；Local ReviewService 有完整命令 | [business-router.ts](../../../server/src/api/business-router.ts#L1533-L1536)、[domain.ts](../../../src/infrastructure/repository/domain.ts#L24-L33)、migration 001 | Local reviews、Server reviews、Production reviews（047–048）三套 | **事实：** Server review 写闭环未开放；Local 契约不能当云端能力。 |
| Export | prepareExport/generate/download；PG ExportRecord 固定 source snapshot，storage 提供文件 | [service.ts](../../../server/src/modules/server-mode/service.ts#L338-L344)、[business-router.ts](../../../server/src/api/business-router.ts#L1537-L1575)、migration 001 | Local export、Production/ZIP/文本导出各有状态；下载还验证 hash/size/mediaType | **事实：** ExportRecord 是交付状态，不等于浏览器下载完成。 |
| Conversation / Message / Artifact | ConversationRepository、Director 写 PG message/run/reply/preview/checkpoint | migrations 022、039、044、050 | messages、reply preview、checkpoint、legacy reply 平行存在；TaskRun 和 message 都可能保存 Artifact 摘要 | **推断：** 回复消息和执行结果必须保持不同 ownership。 |
| ProductionPlan / Batch / TaskOutput / Review | production modules 写 plans、revisions、batches、task executions/outputs/reviews | migrations 025–049、[business-router.ts](../../../server/src/api/business-router.ts#L298-L450) | 与通用 Workflow/TaskRun 共享 project/task 引用，但 lifecycle 独立 | **待决策：** 哪些状态只能投影，哪些可进入通用聚合。 |

## 3. 状态所有权图

~~~mermaid
flowchart TD
  UI[Server Mode React UI\ntransient selection/loading/poll cursor] --> AC[src/api/client.ts\nAPI envelope + CSRF + idempotency + timeout]
  AC --> R[router.ts\nsession/origin/body/requestId]
  R --> BR[business-router.ts\nproject auth + route validation + DTO mapping]
  BR --> AUTH[IdentityService + AuthorizationService]
  BR --> SMS[ServerModeService]
  BR --> WR[WorkflowExecutionApi]
  BR --> DR[Agent runtime/director]
  SMS --> PR[PG Repository ports]
  WR --> WP[WorkflowPersistence + Scheduler]
  DR --> AQ[AgentJobQueue + Runner]
  PR --> PG[(PostgreSQL aggregate payload/revisions/journal)]
  WP --> PG
  AQ --> PG
  WP --> OBJ[(Private object storage)]
  SMS --> OBJ
  PG --> EVT[durable job/event/audit tables]
  EVT --> UI
  COMPAT[Local IDB/localStorage adapters\ncompatibility + regression tests]
~~~

兼容层是独立的旧数据/回归边界，图中不表示 PostgreSQL 向 Local 复制或双写；只读封口是第 8 节的治理候选，并非全部旧 adapter 已经只读。

状态 ownership：

| 状态 | 权威 | 页面可持有副本 | 恢复语义 |
| --- | --- | --- | --- |
| Project/Context/Asset/Definition/Review/Export | PG payload + repository revision | React query result、loading/error、selected ID | API 重新读取；写入 expectedRevision/idempotency |
| WorkflowExecution/TaskRun | PG payload + transition service | detail/nodes/logs 轮询结果 | Scheduler/Runner 写；lease/recovery/event 决定可继续 |
| AgentJob/WorkflowJob lease | job table | 仅映射为运行状态 | claim/heartbeat/fencing/recoverExpired |
| Canvas viewport/selection/undo | React/Canvas controller 内存 | 可刷新丢失 | 不应成为 CanvasDocument 业务事实 |
| Material bytes/derivatives | object storage + metadata | Blob/preview URL 临时 | hash/size/signature 回读，orphan/recovery |
| Conversation stream/checkpoint | PG messages + checkpoint | 当前文本、连接状态 | 断流读取 checkpoint，不能从 UI 文本推断已提交 |

## 4. API 契约矩阵与真实调用方

统一 envelope 见 [api-response.ts](../../../server/src/shared/api-response.ts) 和 [client.ts](../../../src/api/client.ts#L1-L119)。非登录写请求由客户端自动加入 CSRF 和 Idempotency-Key；retryable 错误保留 pending key，非 retryable 清除。

| 能力 | 当前路由 | Handler / Service | 真实调用方 | 约束与状态 |
| --- | --- | --- | --- | --- |
| Auth | POST register/login/logout；GET me/sessions；DELETE sessions/:id | IdentityService + router | 登录 UI、apiClient | mutation origin + CSRF；login/register 例外 |
| Project | GET/PATCH projects/:id；GET context | MembershipService + ServerModeService | ProjectDashboard、ServerModeWorkspace | expectedRevision + idempotency |
| Canvas | GET/POST/PATCH projects/:id/canvases；bindings/placement | ServerModeService + Canvas Repository | ServerConnectionCanvas、server canvas controller | canvas revision、project scope、operation receipt |
| Assets/Materials | assets list/detail/create/version/select；upload/complete/download；output promote | ServerModeService、StorageService | AssetWorkspace、OutputCardAssetDialog、Canvas promotion | version immutable、hash/size/media checks |
| Agent | tasks、plan/revise/validate/confirm、runs、control、invocations | Agent runtime + AgentJobQueue/Runner | AgentWorkspace、Director、tasks/runs UI | plan confirmation；202 async；outcome_unknown 禁止自动 replay |
| Conversation | conversations、messages、rerun/continue、context proposals | ConversationRepository + Director | Director UI | body bounded；preview/checkpoint 可恢复 |
| Workflow Definition | definitions、copy/archive/revisions/catalog/manifests | ServerModeService + Workflow Repository/Registry | Workflow editor、catalog、canvas authoring | v1 read；v2 exact schema/registry；revision conflict |
| Workflow Execution | executions create/list/detail/nodes/logs/cancel/retry/preflight | WorkflowExecutionApi + Scheduler | ProductionTaskRuns、Canvas execution hooks | persisted snapshot；scope/input validation；retry 当前 gated |
| Workflow Output | executions/:id/outputs；canvas workflow-outputs/projection | Output persistence + storage | ProductionTaskRuns、Canvas outputs、Output Cards | slot uniqueness；media verify；promotion idempotency |
| Review | GET reviews、GET review/:id；POST 分支 unavailable | ServerModeService read；Local ReviewService write | ReviewWorkspace、promotion | Server decision/create 未开放 |
| Export | exports list/create/generate/download | ServerModeService + export repo/storage | ExportWorkspace、CloudExportWorkspace | source snapshot fixed；download metadata verify |
| Production | production-plans revisions/proposals/batches/tasks/runs/results | ProductionPlans、BatchCoordinator、fixture runtime | Production UI | owner/editor；revision/explicit confirmation |

当前 API schema 状态：

- 已有强约束：route-local exact key checks、project scope、expectedRevision、Idempotency-Key payload hash、cursor validation、Workflow Registry exact tuple、output media verification。
- 隐式契约：大量 DTO 仍从 JSONB payload cast；前端泛型由调用方手写；错误 code 由多个 Error class 在 handler 边界归一。
- [api-contract-draft.md](../p085-backend-foundation/api-contract-draft.md) 是草案；当前真实路径以 business-router.ts 为准。

## 5. 错误、重试、缓存与事件

| 机制 | 当前实现 | 证据 | 缺口 |
| --- | --- | --- | --- |
| API envelope | apiSuccess/apiFailure，requestId | api-response.ts、router.ts | payload cast 可能造成 DTO 漂移 |
| Client timeout/network | AbortSignal.timeout → REQUEST_TIMEOUT/NETWORK_ERROR retryable | client.ts | download 另一路径，未复用完整 envelope |
| Client write dedupe | fingerprint、inFlight promise、pending request key | client.ts 90–103 | 仅单 tab 内存；刷新后依赖服务端幂等 |
| Server idempotency | journal/command receipts、unique key、payload hash | migration 001、business-router | 子域 key/receipt 命名不完全统一 |
| Optimistic concurrency | expectedRevision + CAS | domain-repositories.ts、ServerModeService | 错误 code/currentRevision 尚未全域统一 |
| Agent recovery | lease/heartbeat/fencing；safe checkpoint 可 requeue；unknown 不自动 replay | job-queue.ts、runner.ts | 与 Workflow recovery 的 code/state 不同 |
| Workflow recovery | lease、recoverExpired、output recovery epoch | scheduler.ts、migrations 017/021 | retry blocked；output recovery 事件未统一读模型 |
| Events/audit | job events、SecurityAudit、operation journal | migrations 007、011、017 | 多种 event payload shape，没有全域 envelope |
| Cache | React state、localStorage current-project、client in-flight map；无 Redux/Zustand | ProjectProvider.tsx、cross-phase storage inventory | stale refresh 由页面自行处理；无 ETag |
| Backoff | poll loop 指数退避最多 30s；API 不自动 exponential retry | poll-loop.ts | 业务重试依赖 caller + idempotency |

## 6. 重复/平行实现清单

1. **Local 与 Server 双模型（P0）。** Local domain/IDB/service 与 Server PG/service 共享部分类型但各有写路径；Server Mode 已是产品入口，兼容适配器需只读标记。
2. **Workflow 四套状态（P0）。** Execution.status、TaskRun.status、NodeRun.status、server_workflow_jobs.state/recovery_state 分别由 API、Scheduler、Runner、SQL 更新。语义应保留，但必须有显式 mapping。
3. **Workflow 结果三重投影（P0/P1）。** workflow_output_slots、output cards、canvas outputs 同时保存结果/来源/发布信息；事实应在 Attempt/OutputSlot 产生，其余只作引用/投影。
4. **TaskStep、NodeRun、ProductionTaskExecution（P1）。** 共享 run/project 引用，却有不同 attempt/review 规则；先定义 cross-domain reference，不直接合并。
5. **AssetVersion/Material Local 与 Server（P1）。** Local AssetStore 的迁移/回滚完整存在，Server upload/material metadata 也能创建记录；需明确导入、来源标记和禁止双写。
6. **Review 三源（P1）。** Local ReviewService、Server reviews/actions、Production task reviews；approved、checked、published 不能互换。
7. **错误类型并行（P1）。** Result/ContractError、IdentityError、PersistenceError、BusinessApiError、WorkflowExecutionApiError、ApiClientError 都部分表达 code/status/retryable，跨层仍依赖 instanceof。
8. **Agent invocation/model usage 平行账本（P1）。** agent_invocations、model_operations、stream logs、内存 usage、React task state 可重复记录 provider/model/status。
9. **Conversation reply/preview/checkpoint（P1）。** durable message、preview、checkpoint、legacy reply 的临时/可恢复/已提交边界需要 lifecycle matrix。
10. **Production Plan 与通用 Workflow（P2）。** 共享 project/task 引用不等于共享聚合；只通过 reference/summary DTO 互联。

## 7. 兼容性约束

**事实**

- PostgreSQL migration 只追加；已应用 migration hash 受校验，不能重写历史 SQL。
- Workflow v1 必须可读；v2 通过 schemaVersion、registryVersion、manifest 精确匹配，禁止 latest fallback 或旧 writer 降级覆盖。见 [p09-b01-contract.test.mjs](../../../scripts/p09-b01-contract.test.mjs)。
- Execution 使用持久化 definition/context/executionPlan snapshot；Registry 变化不能重新解释历史 Run。
- AssetVersion、OutputSlot、Invocation terminal 结果、审计事件采用不可变/追加语义；重试创建新 attempt/run 或复用 operation，不覆盖历史。
- 跨项目读取必须同时通过 session、membership、resource ownership；跨项目资源用 404。
- 写命令需要稳定 idempotency key、payload hash、expectedRevision（适用时）；未知 provider outcome 不得自动重放。
- 凭据、真实用户数据和 provider key 不进入前端或 VITE_ 环境变量；页面只拿 DTO/临时下载能力。
- LocalStorage/IndexedDB 迁移要保留 raw snapshot、原 ID、hash、校验、回滚和失败恢复路径。
- Project 删除受 migration 038 的排队、重试、对象清理边界约束。

**推断**

- API DTO 应最终由共享 schema/contract 导出，避免 route validator 与前端泛型漂移。
- 领域状态与 operational state 需要机器可校验 mapping；不应继续依靠多处 JSONB status 手工同步。
- UI 不应直接访问 PG、object storage 或模型供应商。

**待决策**

- 全域 event envelope 是否纳入下一版契约。
- 是否统一 cursor/limit、error code、currentRevision/recoveryId。
- Local 兼容读取的存续期限、迁移触发方式及跨设备导入范围。
- Workflow retry、Review decision、Production Worker 的首发能力与部署拓扑。
- usage ledger 唯一来源和 Conversation SSE vs polling。

## 8. 优先级治理候选

| 优先级 | 候选 | 证据/收益 | 最小产物 |
| --- | --- | --- | --- |
| P0 | Workflow Execution 状态/输出 ownership | 同一执行由 Execution、TaskRun、Job、NodeRun、Attempt、OutputSlot、OutputCard/CanvasOutput 表示 | 状态映射表 + server read DTO + fixtures |
| P0 | Server/Local 写入口封口 | 架构已声明 Server-only，但 Local facade 仍可被兼容页面/测试调用 | composition-root guard + read-only marker + negative test |
| P1 | Shared API schema/error vocabulary | 前端泛型、route validator、Error class 平行演进 | 版本化 schema + error matrix |
| P1 | AssetVersion → Material → OutputSlot lineage | promotion、Canvas、Export、Agent 共享引用 | lineage query + invariant checker |
| P1 | Agent/Workflow recovery projection | 两套 lease/events/recovery code 给出不同用户显示 | unified recovery projection，底层表不合并 |
| P1 | Review convergence | Server decision 未开放，Local/Production review 平行 | Review ownership/reference ADR |
| P2 | Conversation lifecycle | preview/checkpoint/legacy reply 并存 | message lifecycle matrix + replay fixtures |
| P2 | Production boundary | plan/batch/task/output/review 是独立子域 | cross-domain reference contract |

### 最值得先做的一个完整迁移闭环

建议先做 **Workflow Execution 状态与结果的 Server-only 读模型闭环**：

1. 冻结 Execution.status、TaskRun.status、NodeRun.status、server_workflow_jobs.state/recovery_state、Attempt、OutputSlot、OutputCard/CanvasOutput 的 mapping；保留 v1 reader 和旧 payload。
2. 在 Workflow Runtime Service 增加 versioned execution read DTO，detail/nodes/logs/outputs/promotion UI 统一读取；底层表仍由各自 Repository/Worker 写。
3. 将启动、cancel、worker finalize、output recovery 收敛到 Workflow Runtime transition API，直接更新 TaskRun 的路径包进同一 transition adapter，记录 correlation/causation。
4. 前端先双读比对（旧 projection 仅诊断），再 feature gate 切到新 DTO；Local WorkflowService 保持只读回归路径。
5. 新 DTO 失败或版本不识别时回退旧 reader；不删除旧列/表，不自动 replay unknown outcome；补 stale revision、lease loss、output commit interruption fixtures。
6. 验收 v1/v2 definition read、execution create/cancel/recovery、output promotion、AssetVersion lineage 和 refresh/polling HTTP/PG/browser tests。

完成标准：同一 execution 在刷新、Worker 重启、输出恢复和 promotion 后，页面只需一个 versioned DTO 获得一致状态；历史 Definition/Execution 可读，失败可恢复，unknown 不被自动 replay，旧读路径仍可回滚。

## 9. 只读验证

- npm run typecheck：通过。
- npm run lint：通过。
- node --experimental-strip-types --test scripts/p09-b01-contract.test.mjs：57/57 通过，覆盖 v1/v2 reader/writer、Registry exact tuple、DAG/port/schema、敏感配置拒绝和 downgrade guard。
- node --experimental-strip-types --test scripts/p085-d-server-tool-contract.test.mjs：2/2 通过。
- node --experimental-strip-types --test scripts/f1-workflow.test.mjs：3/3 通过，覆盖 Local Workflow revision/snapshot、Review decision、失败重试/新 Run。
- npm test：未通过，环境原因包括 Fixture 的 Invalid URL、缺少 DATABASE_URL_TEST，以及缺少 .env.postgres；未发现与本次文档有关的业务代码修改。
- 未运行会修改数据库或对象存储的测试；未执行 migration、Docker、浏览器写入或生产构建。
