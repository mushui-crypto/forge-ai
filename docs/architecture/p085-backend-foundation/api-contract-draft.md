# API Contract 草案

草案供 P08.5 实施评审；不是当前服务器路由。统一 `/api/v1`，JSON UTF-8，服务端从认证上下文解析 actor 与 tenant/project membership。所有写请求携带 `Idempotency-Key`；变更现有聚合携带 `expectedRevision` 或 `If-Match`（两种机制选其一后全 API 统一）。ID 保持领域字符串。

## 身份与项目

| 方法/路径 | 用途 | 请求/结果要点 |
|---|---|---|
| `GET /session` | 获取会话和能力 | 用户摘要；不含凭据 |
| `GET /projects` | 列出当前用户可访问项目 | cursor page |
| `POST /projects` | 创建项目/上下文 | 项目 ID、Context/GameSpecification DTO；返回当前 revision |
| `GET /projects/{projectId}` | 读取项目上下文 | 返回 project/context/gameSpec；先授权 |
| `PATCH /projects/{projectId}/context` | 更新上下文 | expected revision + idempotency key |

**待产品决策**：认证方式、登录端点、会话寿命/CSRF 策略及项目角色表。

## Canvas、Asset 与素材

| 方法/路径 | 用途 |
|---|---|
| `GET /projects/{projectId}/canvases`、`GET .../canvases/{documentId}` | 列表与读取 Canvas snapshot |
| `PATCH .../canvases/{documentId}` | revision 条件下提交 object upsert/remove，幂等 |
| `GET /projects/{projectId}/assets`、`GET .../assets/{assetId}` | 资产与完整版本历史 |
| `POST .../assets`、`POST .../assets/{assetId}/versions` | 创建资产/追加版本；遵守现有 AssetService 规则 |
| `POST /projects/{projectId}/materials/uploads` | 创建上传会话，返回 upload ID 与短期受限 URL/服务端流式目标 |
| `POST /projects/{projectId}/materials/uploads/{uploadId}/complete` | 校验 hash/size/MIME 并完成 Material 登记 |
| `GET /projects/{projectId}/materials/{materialId}/download` | 权限校验后返回短期下载 URL/流 |

上传完成与 AssetVersion 绑定是两个明确定义的命令/状态，不允许客户端传任意 S3 key。对象存储 key 服务端生成，下载每次校验项目授权。

## Agent、Workflow 与 Review

| 方法/路径 | 用途 |
|---|---|
| `POST /projects/{projectId}/agent/tasks` | 提交意图并生成待确认 Plan；回 task、plan revision 与结构化步骤 |
| `POST /projects/{projectId}/tasks/{taskId}/plan/confirm` | 确认当前指定 plan revision |
| `POST /projects/{projectId}/tasks/{taskId}/runs` | 使用已确认 plan 创建 TaskRun 与 Job；回 `202 Accepted` + run/job ID |
| `GET /projects/{projectId}/tasks/{taskId}`、`GET .../runs/{runId}` | 读取 Task/Plan/TaskRun 快照 |
| `POST .../runs/{runId}/control` | pause/resume/cancel，expected status/revision |
| `GET .../runs/{runId}/events` | SSE 事件；断线 `Last-Event-ID` 可选，需 snapshot 重同步 |
| `GET /projects/{projectId}/workflows` / `.../executions/{id}` | Definition/Execution 读取 |
| `POST .../workflow-executions`、`POST .../{id}/control` | 创建/控制 WorkflowExecution |
| `GET /projects/{projectId}/reviews`、`POST .../reviews/{reviewId}/decision` | Review 列表和 approve/request_changes/reject |
| `GET .../runs/{runId}/invocations` | 授权下读取 Model/Tool Invocation 与实际 usage |

确认 Plan 与创建 Run 分开，不能由同一个模型输出自动完成授权。错误状态与调用未知态必须在响应 DTO 明确表示。

## Export 与模型状态

| 方法/路径 | 用途 |
|---|---|
| `POST /projects/{projectId}/exports` | 创建 Export Job，固定资产/版本 source snapshot，回 202 + export ID |
| `GET /projects/{projectId}/exports/{exportId}` | 状态、失败码、ready 文件元数据 |
| `GET .../exports/{exportId}/download` | 权限检查后短期下载 |
| `GET /model/providers` | 返回当前账号可用 Provider 能力与配置状态；不返回密钥 |

模型请求是 Agent Runtime 内部操作，不提供给浏览器任意 prompt 的通用 `/models/generate` 业务路由。确有非 Agent 场景时再经独立产品/API 设计。

## 常见响应

成功实体包含 `id`、`projectId`、`revision`/`status`、UTC timestamps；列表使用 `{items,nextCursor}`。命令回包含 `operationId` 与 `replayed`。运行异步命令 `202` 回 `{taskId,taskRunId,jobId,status}`。

错误建议 `{error:{code,message,retryable,recoveryId?,currentRevision?}}`，HTTP 映射：`400` validation、`401` unauthenticated、`403` forbidden、`404` not found（跨项目资源避免泄露存在性）、`409` revision/idempotency/state conflict、`413` payload too large、`429` rate/concurrency limit、`5xx` internal/provider unavailable。不得返回堆栈、SQL、S3 key 或 Provider 原始错误正文。

## 状态读取与分页

SSE 事件只通知 `taskRun.updated`、`workflow.updated`、`review.updated`、`export.updated` 及 revision/cursor；不能包含绕过读取 API 的敏感资源。页面连接时先 snapshot，断线重连后用最新 snapshot 覆盖临时状态。无 SSE 的初期实现可轮询，同一资源结构相同。

## 待产品决策

- 登录/注销/刷新令牌端点与 cookie/token 形式。
- SSE 是首发要求还是先短轮询；事件保留时长和连接上限。
- 资产列表过滤/排序、Canvas patch 粒度、文件限制与导出格式。
- 客户端能看到的 Invocation 字段和日志级别。
