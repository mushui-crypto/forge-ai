# 架构审查

## 基线与方法

**当前已有能力（GitHub main）**：仓库 main 为 commit `df72c12`，架构历史基线描述 React/TypeScript/Vite 浏览器应用及 IndexedDB 逐步建立的领域 Service/Repository。仓库已包含 Node HTTP Server 的 TokenBox Gateway，但它只承接 `/api/ai/*`，静态文件服务与进程内最近 100 条 usage；它不是业务 API 或持久化后端。

**当前已有能力（当前工作区 P08，未提交）**：P08 ADR 与实现文件显示 IndexedDB v5、三个 Agent 扩展 store（`agent_plan_details`、`agent_run_details`、`agent_invocations`），Tool Registry、TokenBox 计划/步骤调用、Invocation 状态与 Journal receipt 恢复。提交前应以 P08 验收为准；本审查不把工作区文件归入 GitHub main。

## 组件审查

| 组件 | 当前已有能力 | 复用判断与 P08.5 差距 |
|---|---|---|
| Service Graph | `createServiceLayer` 组合 Project、Canvas、Asset、Task、Agent、Workflow、Review、Export、Recovery；依赖注入 Mock/Provider | 保留领域 Service 契约和依赖方向。新增服务端 composition root 与适配器装配；不要照搬 IndexedDB 专用初始化和浏览器锁。 |
| Facade | `createFacades` 面向前端的模块门面，隐藏 repositories，提供 view mapping | 前端保留 UI Facade；新建 API application/controller 边界，复用 use-case 语义但不能在浏览器暴露服务端内部对象。DTO 与 ViewModel 分开。 |
| Repository | Project/Canvas/Asset/Task/Workflow/Review/Export/Journal 仓储实现以 IndexedDB 聚合、revision、receipt 为中心 | 保留接口语义、项目隔离、幂等和乐观并发契约；新增 PostgreSQL 实现和事务边界。不能把 IndexedDB record 外形直接当 SQL schema。 |
| Agent Runtime | P08 工作区有计划详情、Runtime Mode、受限 Tool Registry、Model/Tool Invocation 与 pending 恢复语义 | 复用计划校验、工具白名单、显式确认、幂等与 outcome-unknown 原则。运行器迁至 API 进程；模型请求只能由服务端发起。 |
| Task / TaskRun | Task 聚合含 plan、run id；TaskRun 固定计划/上下文快照、步骤、输出引用、预算和日志 | 复用状态与关系；Postgres 保存权威状态、revision、任务事件/收据。加租约/心跳/worker attempt 等运行字段时作为执行元数据，不改变既有状态含义。 |
| Workflow / Review | Workflow Definition/Execution 与 TaskRun 关联，Review 有决策和可选输出版本；Service 已处理复杂跨仓储恢复 | 保留领域状态和人工审批；服务端统一事务覆盖数据库内可原子操作，审阅产物与 AssetVersion 仍用既有命令规则。外部模型/对象存储不在数据库事务内。 |
| Asset / AssetVersion / Material | Asset 聚合含 Specification 与不可变 Version 历史；Material Blob 与 metadata、pin receipt 分开，Canvas/Task 引用 MaterialRef | 保留 ID、版本历史、哈希与来源。云端 Asset metadata/version 在 Postgres，Blob 在 S3；本地 `MaterialRef` 映射到云端对象键/版本，不能把临时浏览器 URL 持久化。 |
| Journal / Receipt | IndexedDB Journal 记录 prepared/domain_committed/completed/aborted；command receipt 支持同事务验证、恢复 | 复用协议目的和幂等键/载荷哈希语义。Postgres 中 Journal 与 receipt 表同业务事务写入；可原子同库时不再模拟跨库恢复。 |
| OperationRecoveryService | 扫描 pending 操作并按领域收据恢复；支持跨 repository/素材阶段 saga | 保留领域恢复策略，重构为 DB transaction 恢复和外部对象补偿协调。S3 写入使用 outbox/状态机，避免声称跨 S3+Postgres 原子。 |
| Model Gateway / Provider Adapter | Node Gateway 代理 TokenBox；前端 ProviderAdapter 对接本地 `/api/ai/*`。适配器暴露 status/stream/structured/image | 复用 ProviderAdapter 概念、超时、错误抑制和 requestId。Node API 内注入 Provider；浏览器不再携带模型请求参数直接访问 Gateway。Token 仅服务端密钥管理。 |
| ModelInvocation | P08 扩展含 provider/model/requestId/usage、输入输出与 pending/succeeded/failed/outcome_unknown；当前 Gateway usage 是进程内列表 | 复用审计字段与未知结果语义；新增 PostgreSQL 永久记录、Actor/Project/TaskRun 关联、脱敏策略及用量查询。不要把未从 Provider 得到的 token 数估作真实用量。 |

## 目标差异

| 维度 | 当前状态 | 目标状态 | 必须完成的改造 |
|---|---|---|---|
| 权威存储 | 浏览器 IndexedDB；跨设备不可见 | PostgreSQL 权威云端数据；本地 Demo 独立可运行 | SQL Repository，事务、revision、备份恢复策略 |
| API | 仅 TokenBox 代理路由 | 同一 Node 模块化单体提供领域 API 与模型 Gateway | 身份中间件、DTO 校验、错误映射、限流与审计 |
| 执行 | P08 在前台浏览器驱动，关闭/刷新只能依赖本地恢复 | API 持久化接受作业，独立 worker/poll loop 可继续执行 | 作业表、租约、取消/暂停检查点、可恢复 Invocation |
| 身份 | 项目作用域和 actor id 存在领域命令，但无云端认证 | 认证用户、成员关系、项目级权限 | 登录/会话、授权模型、跨租户隔离 |
| 素材 | IndexedDB Material Blob | S3 兼容对象存储与数据库元数据 | 预签名或服务端上传、哈希校验、孤儿对象清理 |
| 用量 | Gateway 进程内最近 100 条，浏览器 P08 Invocation 扩展 | 数据库持久 ModelInvocation/Usage | 同运行 ID关联、查询/保留策略 |

## 需调整项

**架构建议**：把现有领域 Service 的接口作为迁移锚点；共享纯领域类型/校验，分别实现 `IndexedDbRepository` 与 `PostgresRepository`，而不是复制两套业务规则。优先抽出环境无关的领域 package 仅在当前结构无法由 Node TypeScript 直接编译时再做最小调整；不迁移 React/Vite，不升级 UI 框架。

**架构建议**：浏览器仍保留 Canvas 编辑、渲染、选择/撤销、快捷键、布局和轻量 ViewModel；远端 Canvas 命令通过 API Facade 持久化。不要将 DOM、Blob URL、拖拽状态或大体积实时指针状态传给服务端。

**架构建议**：对 DB 内聚合修改使用一条 PostgreSQL 事务写实体、revision、receipt、journal/outbox；跨对象存储流程是可重试 saga。优先沿用现有 operationId/idempotencyKey，再决定数据库约束，不另造第二套命令模型。

## 待产品决策

- 云端账号/登录方式、账号邀请与组织/项目成员角色。
- 本地 Demo 是否可登录升级为云端项目；若是，用户选择导入，不能自动合并。
- 云端失败、重复编辑和版本冲突时的 UI 呈现与用户解决方式。
- Task/Invocation/提示词与模型输出的留存、删除、导出和审计可见范围。
- 后台任务是否允许用户离开页面后持续产生费用；暂停、取消和通知体验。
- 不同用户之间 Canvas 与资产素材的授权/共享规则。
