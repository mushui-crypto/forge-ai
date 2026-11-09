# 前后端模块边界

标记规则：**当前已有能力**描述当前浏览器/本地服务职责；**需要新增的能力**为云端计划；**架构建议**为边界；**待产品决策**留在末尾。

## 模块归属

| 模块 | 前端保留 | 后端拥有 | 协作合同 |
|---|---|---|---|
| Project / Context | 项目选择、上下文表单、乐观 UI、错误展示；本地 Demo 模式本地存储 | 项目/Context/GameSpecification 权威记录、revision、成员关系与授权 | DTO + Project Service；云端每次读取/命令按 project scope 授权 |
| Canvas | DOM/Canvas 绘制、视口/缩放/选择/拖拽/撤销、局部临时编辑状态 | CanvasDocument/Object 保存、revision 与冲突校验；Agent 工具执行的 Canvas 写命令 | Canvas API 接受稳定 ID、document revision、幂等键；本地编辑器提交变更，不让 UI 调 Repository |
| Asset / AssetVersion / Material | 素材浏览、预览、选择、客户端文件选择/预览和上传进度 | Asset/Specification/Version 权威生命周期、对象 metadata、校验/版本引用、存储访问控制 | 上传会话或受控流式接口 + finalize；`MaterialRef` DTO，不暴露 bucket/key 凭据 |
| Agent / Task / TaskRun | 用户意图、计划确认、运行状态、日志/步骤视图、暂停/取消交互 | Task/Plan/Run 命令与状态、上下文快照、执行服务；模型/工具调用 | `POST /agent/tasks` 产生 awaiting_confirmation；确认与 Run 启动分开；事件流供页面更新 |
| Workflow | 流程编辑器和节点配置交互 | Definition revision、Execution、NodeRun、运行协调 | 保存/启动/控制 API；Definition 固定 revision，执行归属 TaskRun |
| Review | 审核收件箱、评语/决定表单、状态展示 | Review/ApprovalAction 权威命令、审批权限与输出版本提交 | Review 命令幂等；通过后串接 AssetVersion 与 Workflow/Task 状态 |
| Export | 导出选项、进度、下载体验 | 来源快照、打包/生成任务、权限检查及短期下载地址 | Export Job API + 状态订阅；文件由对象存储短期签名下载 |
| Model Gateway | 选择已开放的模型模式、显示可用状态/错误 | 所有 TokenBox 请求、密钥、超时、限流、供应商错误映射 | Agent Runtime 内部调用 Provider Adapter；浏览器不再提交任意 prompt/context 直连上游 |
| Tool Registry | Agent UI 可展示安全的工具名/步骤 | Registry、参数 Schema、project scope、actor 权限、工具执行与审计 | 工具只由后端 Agent Runtime 调度；每个 Tool 接收服务端身份/项目上下文和独立幂等键 |
| ModelInvocation / Usage | 展示有权限的运行明细与实际可用用量 | Invocation 状态/请求 ID/Provider usage、脱敏与访问控制 | TaskRun/Invocation API；`outcome_unknown` 明示，不误报成功/失败或重复收费 |
| Identity / Permission | 登录、会话 UI、项目成员与授权失败提示；不自判权限 | 身份验证、会话、project membership、RBAC/策略执行、审计 actor | Cookie/短期令牌方案由安全设计定；每个 API 路由默认拒绝，权限从服务端 session 得出 |
| Job Manager / Worker | 页面可以离开；重开后查询持久状态；前台运行可显示事件 | 可持久接受/租赁/心跳/续跑/取消 Job；按需要独立进程运行 | 初期 PostgreSQL jobs/outbox + 同 Node worker loop；Redis 仅在数据库轮询/队列吞吐不足后评估 |

## Service 放置

**当前已有能力**：现有 `ProjectService`、`CanvasService`、`AssetService`、`TaskService`、`AgentService`、`WorkflowService`、`ReviewService`、`ExportService` 及 `OperationRecoveryService` 组成 Service Graph；Facade 做 ViewModel 映射。它们当前通过 IndexedDB Repo 运行。

**架构建议**：

- 前端保留 Presenter/Facade（UI 适配、ViewModel、乐观交互）和 Canvas 控制器/编辑器服务（渲染、手势、撤销）。云端模式使用 `Http*Gateway` 实现与当前 Facade 接近的模块接口；Local Demo 使用现有 IndexedDB Service Graph。两种模式由明确的 `DataMode`/runtime composition 选择，不能隐式双写。
- 后端迁入领域命令 Service、Agent Runtime、Tool Registry、Workflow/Review orchestration、Export job 执行、Identity/Permission、Model Gateway、Postgres/S3 Repository 与 Recovery/Job Manager。
- 边界层校验请求 DTO、身份和权限后调用 Service；不能把业务逻辑堆进 Express/HTTP handler，也不能把 API handler 直接交给前端。
- 现有业务 Service 不需要一对一在浏览器和服务端各实现一份。使用共享领域规则/合同；本地模式可继续用 IndexedDB adapter，云端调用后端 API。

## 交互和实时状态

**架构建议**：首版采用 REST JSON 命令/查询 + Server-Sent Events（或短轮询作为实现简化选择）读取 TaskRun/Workflow/Export 状态。SSE 是单向通知，不作为权威状态通道；断线重连后必须以 API snapshot 重同步。暂不需要 WebSocket/实时协作锁。

命令携带 `Idempotency-Key`、aggregate revision（`If-Match`/body 字段择一规范化）；读取带 cursor 分页。客户端 actorId 不可信，服务端从认证上下文推导 actor。服务端发出的错误使用稳定 code、可读 message、retryable 与可选 recoveryId；不得泄漏 SQL、bucket key 或供应商错误正文。

## 待产品决策

- Local Demo 是否一直离线可用，是否允许导入用户选定的项目快照。
- 首期状态更新使用 SSE 还是轮询；预计并发量、任务时长和通知渠道。
- 是否需要同一项目多人同时编辑，以及 Canvas 冲突后由自动合并还是用户解决。
