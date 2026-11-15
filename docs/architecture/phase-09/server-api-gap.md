# P09｜Server Mode API 覆盖与差距

本表依 `server/src/api/business-router.ts`、`server/src/modules/server-mode/service.ts`、Agent Runtime 与 Storage provider 当前路由分类。状态里的“已实现并测试”仅限表列边界，不表示生产多实例或完整业务闭环。旧 `docs/audits/phase-08.5-C4/api-coverage-matrix.md` 应作为 C4 阶段快照，而非 P09 当前完整状态。

## 覆盖矩阵

| 域/能力 | Server 状态 | 当前边界 / 证据 |
|---|---|---|
| Session / CSRF / Membership / Authorization | 已实现并测试（阶段覆盖范围） | `server/src/modules/{identity,membership,authorization}`、C1-C4 tests；项目资源需按 Project membership scope。 |
| Canvas document/object | 已实现并测试 | `GET/POST /projects/:id/canvases`, `GET/PATCH /canvases/:canvasId`；revision/idempotency、object ref ownership；无 Canvas history endpoint、Workflow Graph port contract 或服务端 canvas collaboration。 |
| Asset / AssetVersion | 部分到可用的 CRUD 范围已测 | list/get/metadata patch/soft-delete/restore, POST asset, POST asset version, nested version-material association；创建要求 project Material；不等同完整版本回滚/发布/审核流程。见 business-router asset branches + C4/E tests。 |
| Material / Object Storage | 已实现并测试的 upload lifecycle | upload session create/status/retry/complete/cancel/cleanup; materials list/get/signed download/preview/delete; PostgreSQL metadata + RustFS/S3 provider. 没有定时清理 Worker、任意孤儿发现或正式供应商运行证据。 |
| Workflow Definition | 已实现并测试 CRUD/revision 的子集 | GET/POST definitions, PATCH definition；PG definition revisions and project scope。Current schema has no typed ports/relationType. |
| Workflow Execution | B03 执行控制 API 已实现；生产创建被能力门禁拒绝 | POST/GET `/workflows/executions`、详情、nodes、logs、cancel、retry；创建仅在测试 Fake Registry 可验证，当前生产 9 个 Registry 节点均不可执行。Retry 因缺少安全 lineage/scheduler 明确拒绝。没有 Scheduler/Node Executor。见 [b03-implementation.md](b03-implementation.md)。 |
| Task / Agent | Agent execution flow 已实现并测试（边界） | GET tasks/run/invocations; POST tasks; POST plan; POST confirm starts durable Agent job; POST run control pause/resume/cancel. Agent Worker supports Mock/TokenBox plan and allowlisted tools, not general WorkflowDefinition scheduling. |
| Provider / Invocation | 部分实现并测试 | Server `TokenBoxAdapter` supports structured LLM and image generation via server credentials; Invocation captures pending/succeeded/failed/outcome_unknown and usage where available. User prompts/validated Agent tools define this path; no generic Workflow Node Model API. |
| Review | 只读 | GET list/detail. POST create and POST decision return 501; Local Review Service is not cloud Review API. |
| Export | snapshot metadata create/list/get; binary closure absent | POST creates Export record/source snapshot; GET reads it. `generate` and `download` unavailable/501, so not a downloadable production export. Local `ExportService` has local file builder. |
| Model endpoint | Agent Runtime only | `/api/ai/structured` and `/api/ai/image` are same-origin browser→server TokenBox facade; auth/runtime policy and actor/project context via Task Agent flow. Avoid client direct provider calls. |

## P09 Server API work required

1. **P09-B**: authenticated Workflow execution create, status/detail, cancel/pause/resume, node/branch execution command; revision-aware `WorkflowService` and durable Worker scheduling. Wire actual POST task-independent workflow route or explicitly compose through current TaskRun semantics; don't create parallel execution endpoint that bypasses Operation/Repository.
2. Definition update with typed ports/edges and v1→v2 compatibility is a contract change: validator in domain Service plus PG/IDB repositories; route must reject invalid ports/cycles and project-crossing refs.
3. Workflow APIs must return status/NodeRuns/log summaries and request IDs; separate execution vs task steps. Paginate histories consistently with current APIs.
4. **P09-D**: server Node executors call registered Provider/Tool Adapter and existing AssetService/Storage; emit immutable AssetVersion and invocation lineage. No provider key to Web.
5. **P09-E**: Review create/decision must check assigned actor permission and atomically/or recoverably synchronize ReviewOperation, WorkflowNodeRun, WorkflowExecution and TaskRun. Export needs generation job + Object Storage output manifest/checksum + authorized download.
6. Upload/material operations remain existing storage module, not duplicated into Workflow API; the runtime passes only Material/AssetVersion refs.

## Provider key / cost boundary

No P09-A operation sent a model request. P09-E implementation should use test doubles or configured TokenBox mocks. Before any real paid model call in later acceptance, require explicit user authorization for the actual model/provider and requested operation; secrets stay server-side. Apply usage/cost ceilings and write invocation before external call; uncertain result is `outcome_unknown`, not auto-retried.

## R1-04｜最小 API 合同（Approved）

统一前缀 `/api/v1/projects/:projectId/workflows`，沿用 executions 名称：

| Method / 相对路径 | Request | Response |
|---|---|---|
| POST /executions | {definitionId,definitionRevision,scope:{kind:all\|single\|dependencies,nodeIds:[]},inputs:[{nodeId,portId,assetId,versionId}],modelOverrides:[]} | 202 {executionId,taskRunId,status,pollUrl,revision,selectedNodeIds} |
| GET /executions | definitionId?,cursor?,limit? | 200 {items,nextCursor} |
| GET /executions/:id | 无 | 200 {execution,revision,recoveryState,summary}，按权限投影 |
| GET /executions/:id/nodes | cursor?,limit? | 200 {items,nextCursor} |
| GET /executions/:id/logs | cursor?,limit? | 200 {items,nextCursor}，仅安全摘要 |
| POST /executions/:id/cancel | {expectedRevision} | 202 {executionId,status,cancelRequested:true,revision} |
| POST /executions/:id/retry | {expectedRevision,reuseSuccessfulOutputs:boolean} | 202 {executionId,taskRunId,retryOfExecutionId,status,revision} |

scope.single 恰有一个 nodeId；dependencies 非空；all 的 nodeIds 必须为空。所有额外/非法字段拒绝，modelOverrides 仅服务端 capability allowlist；不能选择 key/URL。现有 GET 响应字段保留，新增摘要使用可选字段/API capability 版本，不静默改 payload。复用当前响应 envelope 与 requestId。

所有写操作要求 Session/CSRF、Idempotency-Key；同 key/hash 返回原响应。revision 正整数，409 REVISION_CONFLICT / IDEMPOTENCY_CONFLICT / OUTCOME_UNRESOLVED；422 INVALID_GRAPH / INVALID_PORT / INVALID_CONFIG / INPUT_UNAVAILABLE；401 会话失效；404 NOT_FOUND 包括项目/归属/权限拒绝（保持现有 policy）；429 RATE_LIMITED + Retry-After；503 CAPABILITY_UNAVAILABLE/STORAGE_UNAVAILABLE。cursor 为项目+过滤条件绑定的 opaque token，按 createdAt,id 稳定排序，limit 默认 20、最大 100。

| 能力 | Owner | Admin | Editor | Viewer |
|---|---|---|---|---|
| Workflow/Run 摘要、脱敏日志、AssetVersion 读 | 是 | 是 | 是 | 是 |
| Workflow 编辑/执行/重试、模型调用 | 是 | 否 | 是 | 否 |
| 取消 | 全项目 | 否 | 仅本人启动 | 否 |
| 敏感 Prompt/config/Invocation 详情 | 是 | 否 | 是 | 否 |
| 审核决策 | 是 | 否 | 否 | 否 |

依据 `server/src/modules/authorization/policy.ts:can`：Admin 当前只有 READ+ADMIN，不继承 EDIT，review.decide 只有 Owner。R1 保持此语义，任何放宽需要独立产品批准。敏感字段投影是新增约束，不能宣称当前 API 已实现。模型调用同时要求 workflow.execute + agent.execute + provider 可用/额度授权；源素材字节另经 asset.read 与 storage 下载策略校验。每次读取/提交/worker 副作用都重新校验 active membership、resource project 和父子 ID，重放收据也须授权。

限流按 actor+project+command 与项目 in-flight 配额计数，429 前不入队；数值由服务端部署配置并在上线前确认，无配置不启用真实模型。取消仅提出持久控制请求，已发送模型可能继续计费，返回 cancelRequested 不能伪装完成。

旧 `/api/ai/*` Gateway 与项目 Agent API 是不同路径，不能把 Gateway 代理能力当成已经具备上述项目权限和 TaskRun 关联；P09 正式节点只走项目 Runtime。


## P09-B02 实际状态（2026-11-11）

B02 persistence primitive 已由 B03 的 `WorkflowExecutionApi` 消费：Service 校验指定 Definition revision、Graph、scope 与固定 AssetVersion refs，再将校验后的对象交给单事务持久化入口。现在有执行控制 API，但无 Scheduler/Node Executor；生产创建因 Registry 不可执行而拒绝。

## P09-B03 实际状态（2026-11-11）

API 路径、角色、投影、错误码、限流及本地 PG 测试证据见 [b03-implementation.md](b03-implementation.md)。`/logs` 只暴露事件类型/时间/id，不暴露事件 payload；`/events` 不作为第二套同义公开路由。Retry 暂时返回 `503 CAPABILITY_UNAVAILABLE`，不创建尝试。


## P09-C01-G01｜Definition 响应权限补齐（2026-11-12）

Definition 列表、新增详情及 `?revision=N` 统一返回 `kind: summary|detail`。Admin/Viewer 仅白名单摘要（固定安全名称）；Owner/Editor 读取去凭据的业务定义。Execution/Task/TaskRun/Invocation 关联读取同样封闭快照与 payload 旁路。原始存储与 Scheduler 不变；含投影标记的对象不得回写。具体兼容性、测试和限制见 [G01 实施与验收证据](c01-g01-definition-read-projection.md)。这是 ADR P09-04/P09-05 的实施补充，不修改其原始决策。
