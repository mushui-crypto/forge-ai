# FORGE AI 首轮系统架构地图

2026-11-29 更新：唯一 ZIP/hash/name 实现已移至 `src/shared/export-file-builder.ts`，五个 server 与 Local 调用方均已切换，旧路径已删除；[ADR/合同与验证](./06-shared-export-builder.md)。下文旧路径叙述保留为原盘点快照，图中归属已更新。

盘点日期：2026-11-28
工作区：mushui-crypto/arch-map，基线提交 ee92ef4
盘点性质：只读架构盘点；本文记录当前代码事实、基于事实的推断和待确认事项。目录名、历史提案和验收文档不会被当作当前实现，除非代码或命令结果能对应验证。

## 范围和方法

本轮扫描覆盖：

- src/：218 个 TypeScript/TSX 文件；包含当前 Server Mode 浏览器入口、共享领域契约、旧的本地/IndexedDB 适配图、UI 与兼容实现。
- server/src/：114 个 TypeScript 文件；包含 HTTP、身份/授权、PostgreSQL 持久化、Agent Runtime、Workflow Runtime、生产计划、对象存储和 Worker。
- scripts/：306 个脚本/测试文件；数据库迁移 45 个 SQL 文件。
- 运行时入口、依赖导入、持久化/浏览器存储读写、模块导出、最大文件和重复文件名。
- 现有静态检查、构建和默认测试命令。

依赖结论来自直接相对导入和 @/ 导入扫描。仅类型导入会单独标记；它们可以形成编译时 SCC，但不等于运行时环。没有把目录名解释成业务职责，职责以入口、导出、调用和存储行为为准。

## 当前运行边界

**事实**

- 浏览器入口是 src/main.tsx。根路径懒加载 src/server-mode/ServerModeWorkspace.tsx，/admin 懒加载 src/admin/SiteAdminWorkspace.tsx；其它路径显示找不到页面。
- src/main.tsx 会移除已退役的 mode、phase03、forge-reset 查询参数，因此当前产品入口不会挂载旧 Demo 工作区。
- 服务端入口是 server/src/index.ts。它创建 Node HTTP Server，调用 createForgeApi，可挂载 PostgreSQL、Agent Worker、Workflow Scheduler、生产批次 Worker、对象存储/派生 Worker 和项目删除 Worker；非 API 请求由同一进程提供 dist/ 静态文件。
- API 入口依次经过 server/src/app.ts、server/src/api/router.ts 和 server/src/api/business-router.ts。业务路由覆盖 project、context、canvas、assets、tasks/runs、workflows、reviews、exports、storage、production-plans、game-engines、conversations、agent-traces 等资源。
- Provider 密钥和 TokenBox 直连代码位于服务端 server/src/modules/agent-runtime/tokenbox-adapter.ts；浏览器 src/ai/tokenbox-adapter.ts 只请求同源 /api/ai/*。

**推断**

- “Server Mode only”是入口事实；src/app/bootstrap、src/services、src/infrastructure/database 仍存在，代表兼容/回归边界，而不是当前根路由的唯一依赖。
- 当前部署单元是单体 Node HTTP 进程加进程内轮询 Worker；生产多实例、独立队列和独立模型服务不是当前代码结构。

**待确认**

- 生产环境是否仍允许同一 Node 进程同时承担静态文件、HTTP API 和所有 Worker；server/src/index.ts 没有将这些角色拆成独立部署入口。
- src/ai/tokenbox-adapter.ts 对外暴露的浏览器兼容接口是否仍有实际产品调用方，还是应仅保留为旧回归路径。

## 模块与职责表

| 模块 | 当前职责（代码事实） | 主要状态/依赖 | 边界判断 |
| --- | --- | --- | --- |
| src/main.tsx | React 根挂载、路径选择、懒加载、Chunk 重试、错误边界 | 浏览器 URL/React | 当前产品 Composition Root |
| src/server-mode/ | Server Mode 页面、项目/画布/Workflow/Output/Review/Export/Membership/Agent UI 及 API 编排 | React state、apiClient、共享契约、服务/展示辅助函数 | 当前产品 UI 壳；ServerModeWorkspace.tsx 是 2154 行的页面级组合点 |
| src/components/canvas/ | 画布 DOM/Canvas 渲染、拖拽、选择、连接、Undo/Redo、生成结果交互 | React state/ref、部分 browser storage、Canvas DTO | 画布交互与渲染；CanvasWorkspace.tsx 3383 行，承担过多协调职责 |
| src/components/ui/、src/design-system/ | shadcn/Radix 基础控件和设计令牌 | React/CSS/Radix | UI 基础层；不应承载领域写入 |
| src/app/service-access/ | 浏览器到 API 的窄 Port/Facade（canvas resource、connection、execution、material upload/preview 等） | apiClient、共享 DTO、部分旧 service | 是理想的 UI/后端边界，但当前部分页面仍直接访问 src/services 与 repository |
| src/api/client.ts | 同源/配置 API 请求、错误封装、JSON/流读取 | 浏览器 fetch | UI 的 HTTP 传输层 |
| src/infrastructure/repository/domain.ts、contract.ts、graph/binding/registry 文件 | Canvas、Asset、Workflow、Task、Review、Export、Agent Runtime 等共享值契约和校验/图算法 | 纯类型、纯校验为主 | 服务端和浏览器共同依赖；当前是跨层耦合的主要承载点 |
| src/infrastructure/repository/*Repository.ts、src/infrastructure/database/ | 旧本地领域仓储、IndexedDB 事务、操作日志、锁、ID 分配 | IndexedDB、DatabaseManager、Browser Locks | 兼容/回归存储图；不是当前 Server Mode 的 PostgreSQL 实现 |
| src/services/* | Project/Canvas/Asset/Workflow/Task/Review/Export/Agent 的本地服务实现，带 Result、操作收据和恢复语义 | 旧本地 repository/IndexedDB、src/ai | 与服务端领域实现存在平行职责；需明确保留范围 |
| src/app/bootstrap/runtime.ts、ServiceProvider.tsx | 组装旧本地 service graph | IndexedDB、锁、src/services/index.ts | 当前根入口不挂载；仍被若干旧组件/回归测试引用 |
| server/src/api/* | HTTP 路由、认证/CSRF、业务资源 dispatch、错误映射 | Identity、Authorization、各领域模块、PG | API 适配层；business-router.ts 1643 行，是高耦合热点 |
| server/src/modules/identity/ | 注册、登录、Session/CSRF、身份查询 | PostgreSQL | 服务端身份权威 |
| server/src/modules/membership/、authorization/ | 项目成员、角色策略、资源归属、安全审计 | PostgreSQL、项目 scope | 访问控制边界 |
| server/src/modules/server-mode/ | Server Mode 的 Project/Canvas/Asset/Task 等领域协调、草稿、生命周期 | PostgresRepositorySet、共享 domain/graph/binding | 服务端领域服务；被 API、Workflow、Agent 共同调用 |
| server/src/persistence/ | PG pool、事务、迁移、领域 repository set、版本/状态/关系校验 | pg、45 个 migration、共享 domain/graph/registry | Durable state 的基础设施；不是 UI 层 |
| server/src/modules/agent-runtime/ | Director、对话、计划审核、Tool Registry、队列、租约、模型调用、trace/recovery | PG、Identity/Authorization、Storage、Workflow/Production、TokenBox | Agent 执行与审计边界；当前直接穿透共享 src 契约和部分旧 service |
| server/src/modules/workflow-runtime/ | Workflow API、定义校验、scheduler/lease、executor、Canvas binding/projection、输出 staging/promotion、媒体安全 | PG、Storage、Agent provider、共享 Workflow graph/registry | 复杂核心运行时；模块内职责和导入网较密 |
| server/src/modules/production-plans/ | 生产计划、任务、批次、Proposal/Review/Lineage、结果与预算 | PG、Agent Runtime、src/production/domain.ts | 业务子域；当前由 API、Agent、Worker 多方进入 |
| server/src/modules/storage/ | S3/RustFS provider、上传/下载签名、媒体元数据、派生处理 | PG metadata、S3-compatible storage、sharp/子进程 | 文件内容与元数据分离；凭据只在服务端 |
| server/src/modules/asset-skills/、game-engines/ | Asset Skill worker、图像/多视图/角色处理、游戏引擎 starter | Storage、导出 builder、共享 skill/catalog | 后台能力；部分实现反向依赖 src/services/export |
| server/src/modules/worker/ | 通用轮询 Worker loop、租约/调度辅助 | 进程内定时器 | 当前不是独立队列服务 |
| src/production/、src/game-engines/、src/agent/* | 生产/引擎/Agent 共享契约、提示/Artifact/计划结构 | 浏览器与 server 均可导入 | 共享契约和提示逻辑混合，应继续缩小可依赖面 |

## 依赖关系图

下图是根据当前直接导入归并出的主要边，不是目标架构；边越过 src/server 边界时标出“共享/兼容”。

```mermaid
flowchart TD
  subgraph Browser["浏览器产品入口"]
    Main["src/main.tsx"]
    SM["server-mode UI"]
    Canvas["components/canvas"]
    Access["app/service-access + api/client"]
    Legacy["app/bootstrap + services"]
    LocalInfra["infrastructure/database + local repositories"]
  end

  subgraph Shared["共享 src 契约与辅助"]
    Domain["infrastructure/repository/domain + contract"]
    Graph["workflow-graph / binding / node-registry"]
    AgentContracts["src/agent + src/production + game-engines"]
    ExportBuilder["shared/export-file-builder"]
  end

  subgraph Server["服务端运行时"]
    HTTP["api/router + business-router"]
    Auth["identity / membership / authorization"]
    Mode["modules/server-mode"]
    Agent["modules/agent-runtime"]
    Workflow["modules/workflow-runtime"]
    Production["modules/production-plans"]
    Storage["modules/storage + asset-skills"]
    Workers["worker loop / scheduler"]
    Persistence["persistence/postgres + domain-repositories"]
  end

  Main --> SM
  SM --> Canvas
  SM --> Access
  SM --> Domain
  SM --> Graph
  Access --> HTTP
  Legacy --> LocalInfra
  Legacy --> Domain
  Legacy --> AgentContracts

  HTTP --> Auth
  HTTP --> Mode
  HTTP --> Agent
  HTTP --> Workflow
  HTTP --> Production
  HTTP --> Storage
  Mode --> Persistence
  Agent --> Persistence
  Workflow --> Persistence
  Production --> Persistence
  Storage --> Persistence
  Workers --> Agent
  Workers --> Workflow
  Workers --> Production

  Server -. "共享类型/校验/图逻辑" .-> Domain
  Server -. "共享 registry/binding" .-> Graph
  Agent -. "共享 Artifact/计划/生产契约" .-> AgentContracts
  Production -. "共享生产契约" .-> AgentContracts
  Storage -. "当前直接复用导出 builder" .-> ExportBuilder
```

**边界事实**

- 依赖扫描得到：server/src/modules 共 103 个文件；该目录的导入边依赖 src/infrastructure、src/agent、src/production、src/game-engines，并有少量依赖 src/services。
- 服务端直接依赖 src/services/export/file-builder.ts 的已验证调用方包括 server/src/modules/asset-skills/image-skills.ts、character.ts、server-mode/zip-export.ts、workflow-runtime/output-card-export.ts、game-engines/starter.ts。
- 浏览器 server-mode 直接依赖 src/services/workflow/*、src/infrastructure/repository/* 和 src/app/service-access/*；因此“UI 只通过窄 Port 访问后端”目前是部分成立。
- server/src/persistence/domain-repositories.ts 同时实现 PG 读写和 Workflow/Review/Asset 关系校验，并依赖共享 graph/registry；持久化层并非只做 SQL 映射。

## 关键数据流

### 1. 浏览器启动与 API 请求

1. src/main.tsx 根据 pathname 选择 Server Mode 或站点管理。
2. ServerModeWorkspace 懒加载各页面和画布/Workflow 子模块。
3. UI 通过 src/api/client.ts 或 src/app/service-access/* 发起同源 /api/v1 请求；部分历史路径仍直接使用 src/services/* 的本地接口。
4. server/src/api/router.ts 处理 CORS、Session/CSRF、body 限制和 API 分流，再由 business-router.ts 调用领域模块。
5. 结果通过 JSON/流或签名对象存储 URL 回到浏览器；UI 将持久化结果投影到 React state。

### 2. Canvas 编辑、绑定与 Workflow 执行

1. CanvasWorkspace、useServerCanvasController 和 WorkflowConnections 在浏览器维护对象、连接、选择、相机和临时撤销状态。
2. 保存请求携带 project/document/revision/idempotency 信息，进入 ServerModeService 和 PG repository。
3. Workflow 绑定由共享 workflow-binding/graph 逻辑检查；执行请求进入 WorkflowExecutionApi。
4. API 创建/读取 execution、job、node run；进程内 WorkflowScheduler 领取租约并调用 executor。
5. executor 调用文本/图像 provider 或 fixture；媒体经过 decode/admission/isolation、output staging 和 quota 检查，结果写 PG metadata/outputs，文件进入私有对象存储。
6. Output promotion 通过服务端授权和幂等检查创建 Asset/AssetVersion 或 Canvas projection；浏览器轮询 execution/output 并刷新视图。

### 3. Director/Agent

1. Director.tsx 提交 conversation prompt、canvas/context 引用和恢复控制。
2. API 进入 DirectorService/ConversationRepository，写入对话、Task/Run、Job 和 plan 状态。
3. ServerAgentRunner 通过租约领取 Job，调用服务端 TokenBoxAdapter。
4. 结构化结果经 server-tool-contract 和 tool-registry 校验；工具可读 project/context/canvas/assets，可写受限 Canvas/Asset/Production 数据。
5. 调用结果、provider request/usage、trace 节点和恢复信息写回 PG；浏览器的 Agent Trace 页面仅读取 API 投影。

### 4. 上传、媒体和导出

1. 浏览器先通过 API 创建 upload session 或请求 material 资源。
2. 服务端写入上传会话/metadata，签发私有 S3/RustFS URL；内容不经浏览器暴露服务端凭据。
3. 上传完成后服务端验证大小、媒体类型、checksum/metadata，并由派生 Worker 调用 sharp 或受限子进程。
4. 导出/下载使用 server-side repository 与 signed URL；部分 ZIP/text 组装仍复用 src/services/export/file-builder.ts。

## 状态所有权

| 状态 | 权威所有者 | 其它副本/投影 | 主要风险 |
| --- | --- | --- | --- |
| 用户、Session、CSRF、成员角色、权限 | PostgreSQL + Identity/Membership/Authorization | 浏览器 cookie、内存 actor | 不能把浏览器身份状态当权威 |
| Project、Context、Canvas document/object、Workflow definition | PostgreSQL repository / ServerModeService | React state、URL query、sessionStorage 当前 project/draft | UI 草稿和已提交 revision 需要继续区分 |
| Asset、AssetVersion、Review、Export、Material metadata | PostgreSQL；文件内容在 S3/RustFS | Output Card/Asset UI、签名 URL 缓存 | metadata 与对象生命周期跨模块 |
| Workflow execution、NodeRun、Agent Task/Run/Job、trace | PostgreSQL；Worker lease 由 PG/进程共同维护 | UI polling state、进程内 scheduler/runner | 进程重启依赖 durable checkpoint，单进程轮询限制扩展性 |
| Provider in-flight / concurrency | 进程内 TokenBoxAdapter、scheduler attempts/worker timers | 无 durable 权威 | 多实例下每进程限额不等于全局限额 |
| Canvas 选择、视口、Undo/Redo、连接拖拽 | React state/ref | CanvasWorkspace/WorkflowConnections 的 localStorage journal 或 sessionStorage intent | 多组件同时协调，刷新语义分散 |
| 浏览器当前项目、Director target/submission、promotion/placement intent | sessionStorage（多个组件各自 key） | URL query、React state | 共享可变状态没有集中 owner |
| Legacy local workspace 数据 | IndexedDB/DatabaseManager、部分 localStorage | 旧组件、回归 fixture | 与 Server Mode 共存但入口已不挂载，迁移/回滚边界需继续守住 |

## 循环依赖候选与跨层访问

### 循环候选

**事实**

- 全部静态导入图存在两个明显的强连接区：src/infrastructure/material 与 src/infrastructure/repository，以及 server/src/modules/workflow-runtime 内部。
- 精确到运行时导入（排除 import type 和类型查询）后，本轮未发现可证明的运行时 import cycle。
- src/infrastructure/repository/domain.ts -> material-storage.ts、material-storage.ts -> material-reference-checks.ts，而 material-reference-checks.ts 中对 domain 的引用是类型查询；这是编译时 SCC/耦合候选，不应直接当运行时环。
- Workflow Runtime 中 output-staging.ts 运行时调用 outputs.ts，而 outputs.ts 对 MediaEntry 是类型导入；persistence.ts、state.ts、canvas-projection.ts 间也混合了运行时和类型边。当前更准确的结论是“模块内高耦合和潜在拆分点”，不是已证实运行时循环。

**推断**

- 如果未来把类型导入改成值导入、或在 shared helper 中加入副作用，现有 SCC 很容易变成真正的启动/初始化顺序问题。
- Workflow Runtime 应建立单向的 API/Scheduler -> orchestration/state -> executor -> output/storage 依赖规则，并把共享纯类型移出运行时模块。

### 跨层访问

- 服务端 API/模块直接依赖 src/infrastructure/repository 的 domain、graph、binding、node registry、canvas-generation 等；这保护了共享契约的一致性，但把 server application layer 与 browser/local infrastructure 的目录边界绑在一起。
- 服务端 Asset Skill、游戏引擎和导出路径直接依赖 src/services/export/file-builder.ts，形成 server -> legacy service 的反向箭头。
- src/server-mode 直接依赖 src/services/workflow/* 和 repository 实现，UI 仍可越过 app/service-access。
- src/services/* 依赖 src/infrastructure/database/local repository，服务端则另有 server/src/persistence；同一领域概念存在双实现。
- UI 未发现直接导入 server/src 或 TokenBox provider；模型供应商直连仍在服务端，符合密钥边界。

## 重复实现候选

以下是按名称、导入方向和实际行为确认的候选，不代表可以直接删除：

| 候选 | 证据 | 影响 |
| --- | --- | --- |
| TokenBox 适配器双实现 | src/ai/tokenbox-adapter.ts 是浏览器到 /api/ai/* 的 SSE/JSON client；server/src/modules/agent-runtime/tokenbox-adapter.ts 是服务端 provider、并发、超时、usage 和 outcome-unknown 实现 | 同名协议容易漂移；应明确“浏览器 transport contract”和“服务端 provider adapter”是两个有意不同的端口 |
| Agent Tool Registry 双实现 | src/services/agent/tool-registry.ts 绑定本地 Project/Canvas/Asset service；服务端 tool-registry.ts 绑定 PG、Authorization、Asset Skill、Production Plan | 工具名/schema/写入语义可能分叉；应共享最小 schema，运行时实现分开 |
| Canvas/Workflow/Asset 等领域 service 双实现 | src/services/{canvas,workflow,asset,project,task,review,export} 对 IndexedDB；server 对应 server/src/modules/server-mode、workflow-runtime、production/storage | 迁移和回归成本高；不能仅按同名判断可替换 |
| Export builder 被 server 复用 | src/services/export/file-builder.ts 被 Asset Skill、ZIP export、Workflow output export、game starter 直接导入 | legacy service 变成 server 运行时依赖，边界不清 |
| Workflow domain/graph 校验重复 | 浏览器 src/services/workflow/workflow-service.ts、共享 workflow-graph.ts、PG domain-repositories.ts 都做节点/边/版本/状态校验 | 校验顺序和错误码可能不一致；应抽纯规则并让各 adapter 调用 |
| 本地 IndexedDB 与 PG Repository | src/infrastructure/database/database.ts + local repositories 与 server/src/persistence/postgres.ts + domain repositories | 两套一致性/幂等/恢复语义，兼容期必须有明确 owner |

## 明显浅模块与过大模块

**浅模块候选**

- server/src/app.ts 仅包装 createApiHandler；它作为 Composition Root 入口有价值，但没有独立领域职责。
- src/services/index.ts、src/infrastructure/repository/index.ts 主要是旧 service/repository 聚合导出；应确认是否仍需要作为公共入口。
- src/api/client.ts 是合理的 transport facade，不建议因代码短而删除。
- src/app/service-access/* 多数是有意义的窄 Port；是否浅模块要看调用方是否已全部切换，不能按行数决定。

**过大/高耦合模块**

- src/components/canvas/CanvasWorkspace.tsx：3383 行，集成 DOM 渲染、交互、生成、历史、localStorage 和 prototype 行为。
- src/server-mode/ServerModeWorkspace.tsx：2154 行，集成路由状态、项目/资产/Canvas/Workflow/Output/Export/Agent 等 UI 状态。
- server/src/api/business-router.ts：1643 行，集中大量资源路径、授权、事务和服务构造。
- server/src/modules/agent-runtime/runner.ts：841 行，混合 job lease、模型调用、checkpoint、恢复和结果提交。
- src/server-mode/WorkflowDefinitionEditor.tsx、server/src/modules/workflow-runtime/api.ts、server/src/modules/production-plans/batches.ts 也是超过 350 行的协调点。

## 风险与收益排序：前 10 个治理任务

排序同时考虑用户体验、开发体验、Agent 可维护性和迁移风险；序号不是立即实施承诺。

| 排名 | 任务 | 风险 | 收益 | 首步 |
| ---: | --- | --- | --- | --- |
| 1 | 固定并验证“Server Mode 产品入口 / local 兼容图 / server runtime”三条边界 | 入口回归或旧数据误写 | 降低 Agent 误调用、双写和数据归属风险 | 增加只读依赖边界报告和入口 smoke check |
| 2 | 为共享 domain/contract/graph/registry 建立明确的纯契约边界 | 共享类型移动可能影响 103 个 server 模块 | 消除 server 依赖 browser/local infrastructure 的歧义 | 先统计值导入/类型导入，禁止新运行时副作用 |
| 3 | 拆分 business-router.ts，保持 URL/错误 envelope 不变 | 路由行为、授权和幂等回归 | 提升定位速度和 Agent 变更可审阅性 | 按资源域提取纯 handler，先不改 API |
| 4 | 拆分 CanvasWorkspace.tsx 和 ServerModeWorkspace.tsx 的状态 owner | 画布交互、键盘、窄屏和历史行为回归 | 用户体验与开发体验同时改善 | 先抽纯 reducer/selector 和 storage adapter，保留现有组件入口 |
| 5 | 规定 Workflow Runtime 单向依赖，移除模块间反向 helper 依赖 | 执行/输出/恢复边界容易被改坏 | 降低运行时环和重启恢复风险 | 生成值导入图门禁，先迁移无副作用纯函数 |
| 6 | 共享 Agent tool schema，分开 local/server executor | 工具输入和错误码不一致 | Agent 计划可预测，服务端授权更清晰 | 只提取 schema/名称常量，不合并执行实现 |
| 7 | 收敛 server 对 src/services/export 等旧 service 的反向依赖 | 导出/Asset Skill 产物回归 | 形成 server -> shared contract -> adapter 方向 | 先复制为明确 server port 并加等价测试，再删除旧箭头 |
| 8 | 集中浏览器 session/local storage owner 和恢复语义 | 刷新/多标签/旧数据兼容回归 | 减少共享可变状态和隐式意图 | 盘点 key、schema、TTL、清理点，先加只读诊断 |
| 9 | 明确 PG 与 IndexedDB 的数据权威和迁移路径 | 误迁移或静默覆盖 localStorage/IndexedDB | 降低数据丢失和双实现维护成本 | 保持现有 localStorage，先做备份/校验/回滚演练 |
| 10 | 建立测试环境前置检查和架构静态检查 | CI 需要维护新检查 | 让失败可区分“代码回归”与“环境未就绪” | 检查 DATABASE_URL_TEST、.env.postgres、Docker/PG/S3，再运行集成 fixture |

## 第一批安全迁移建议

以下建议可在获得方案确认后按小 PR 执行，均可保持数据结构和 API 不变：

1. **只读边界门禁**：新增脚本输出值导入图，禁止 src/server-mode 新增对 local repository/DatabaseManager 的值导入，禁止 server 新增对 src/services 的运行时导入；先报告再阻断。
2. **提取纯契约**：从 src/infrastructure/repository/domain.ts、contract.ts、Workflow graph/registry 中提取无副作用的类型和校验入口，先以 re-export 兼容旧路径；不移动存储实现。
3. **API 路由拆分**：把 business-router.ts 按资源域提取 handler，保持 isBusinessPath、HTTP status、error envelope、授权和幂等 key 原样，逐组运行现有 fixture。
4. **Provider/Tool 接口对齐**：为浏览器 TokenBox transport、服务端 TokenBox provider、local/server Tool Registry 写最小 contract 文档和 schema 测试，不合并具有不同安全边界的实现。
5. **测试环境 preflight**：在 npm test 的集成 fixture 入口提前检查 DATABASE_URL_TEST、.env.postgres、Docker/PG/RustFS；缺前置条件时输出单一可读的 skipped/blocker，而不是产生大量 Invalid URL。

## 事实、推断、待确认清单

### 已验证事实

- 当前根路径加载 Server Mode，/admin 加载站点管理；旧 query mode 不再挂载 Demo。
- 服务端为 Node HTTP + PostgreSQL/S3-compatible storage + 进程内 Agent/Workflow/Production/Derivative/Deletion Worker。
- src 与 server/src 之间存在大量直接共享导入；server 直接复用 shared domain/graph/registry，也有少量复用旧 services。
- 未发现排除类型导入后的可证明运行时 import cycle；静态 SCC 主要由类型查询和 Workflow Runtime 内部高耦合组成。
- UI 通过 API client/窄 Port 与服务端通信，未发现 UI 直接携带 TokenBox 密钥或导入 server provider。
- Durable state 主要由 PostgreSQL 和对象存储承担；浏览器 React、sessionStorage/localStorage、进程内 Worker 状态仍大量存在。

### 基于事实的推断

- 当前最大的降熵机会是边界收敛和状态 owner 明确，而不是更换框架或立即搬迁目录。
- business-router.ts、ServerModeWorkspace.tsx、CanvasWorkspace.tsx 和 Workflow Runtime 是最可能产生跨层回归的协调点。
- 同名 local/server service 并非可直接互换；应先共享纯契约和验证规则，再逐步拆 adapter。

### 待确认事项

- 兼容 local/IndexedDB 图的正式保留期限、产品外调用方和删除门槛。
- PG/S3/Worker 在生产是否拆为独立部署单元，以及全局并发/租约策略。
- src/services/export/file-builder.ts 作为 server 依赖的目标归属。
- Agent Tool Registry 是否需要兼容 local fixture；server registry 的生产工具版本/发布策略。
- 浏览器多标签、刷新和 offline 场景下 session/local storage 的可接受恢复语义。
- 真实生产 provider、对象存储和 Linux cgroup 验收环境是否已配置；本轮没有伪造这些前提。

## 本轮验证基线

运行环境：

- Node.js v24.18.0
- npm 11.16.0
- Docker Server 29.6.1，OSType=linux，cgroup v2
- 工作区初始状态：package-lock.json 已有未提交改动；本轮未修改或暂存该文件。

命令与结果：

| 命令 | 结果 | 备注 |
| --- | --- | --- |
| npm run typecheck | 通过 | tsc --noEmit exit 0 |
| npm run lint | 通过 | ESLint 覆盖 src server/src vite.config.ts，exit 0 |
| npm run build | 通过 | tsc -b && vite build；Vite 转换 2114 modules，exit 0 |
| npm test | 失败（476 通过 / 129 失败） | 大量 fixture 在缺少 DATABASE_URL_TEST 时以 TypeError: Invalid URL 失败；另有 1 项直接因缺少 .env.postgres 报 ENOENT。这不是本轮代码改动造成的，因为本轮只新增文档 |
| docker info | 可用 | Linux、cgroup v2；尚未运行 PP V1.1 全验收脚本，避免在只读盘点中生成大量 evidence 文件和容器副产物 |

集成测试前提来自 scripts/lib/p09-c02-03-fixture.mjs：需要 DATABASE_URL_TEST 指向本机 54330 的 forge_ai_test，并通常需要 PostgreSQL/S3/HTTP fixture；当前工作区没有 .env.postgres。因此不能把默认 npm test 的失败解读成全量业务回归，也不能把未运行的 Linux 验收解读成通过。

## 交付边界

本轮只新增本文件；没有修改业务实现、配置或测试行为，也没有改变既有 localStorage/IndexedDB 数据。后续任何核心数据结构迁移、大规模目录移动、框架/部署拆分都应先提交独立方案并等待确认。
