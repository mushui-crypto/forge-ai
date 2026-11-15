# P09-A｜当前实现审查

## Git 与证据边界

- 当前分支 `main`，与 `origin/main` 同为 `f58e61f`，且 P08.5 提交在 HEAD 历史中。未执行 Git 写入或清理。
- 工作区已有 8 个被修改文件及未跟踪原型、集成文档/zip、`prototype-service.ts`。`git diff` 未显示对冻结 `infrastructure/repository/domain.ts`、Workflow Repository/Service、DB schema 或 Server API 的修改；仍须在后续代码阶段把这些现存差异作为用户工作保留。
- 证据来源优先级：运行时实现与自动化 > 当前 API 路由 > 阶段报告 > `docs/architecture/README.md` 的历史快照。尤其 `docs/audits/phase-08.5-C4/api-coverage-matrix.md` 的早期状态未覆盖之后的 Agent Runtime 与 Storage E 实现；按当前路由重新分类见 [API 差距](server-api-gap.md)。

## 能力矩阵

| 领域 | 当前实现 / 证据 | P09 可复用 | 缺口 |
|---|---|---|---|
| Canvas 渲染 | `src/components/canvas/CanvasWorkspace.tsx` 渲染普通 DOM 对象，`DotMatrix.tsx` 绘网格；CSS transform/相机实现平移缩放。画布视图投影在 `src/presentation/canvas-mapper.ts`。 | 手势、选中、对象移动/尺寸、层级、撤销重做、本地操作恢复、Project 隔离；`CanvasService` / Repository。 | 无领域边/端口、节点配置面板协议或执行状态映射；当前视口不是 CanvasDocument 持久化字段；没有规模化裁剪/性能基准。 |
| Canvas 数据 | 冻结 `CanvasDocument {id,projectId,revision,objectIds,...}` + `CanvasObject {kind,position,size,content:Json,references,source,revision}`，见 `src/infrastructure/repository/domain.ts`。 | `content` 可 JSON 扩展；references 已支持 Asset/Version/Object 引用；Canvas Service 校验项目归属、素材、来源及 revision。 | position/content 承担实际画布状态；无正式 CanvasGraph、group 或 viewport 契约；视图字段不可直接视作持久化领域字段。 |
| Local Canvas 保存 | `useCanvasController.ts` 通过 Facade → CanvasService 自动保存；IndexedDB `canvas_documents` 聚合事务、Journal/Receipt、revision 和冲突/恢复；`canvas-repository.ts` 校验项目与 MaterialRef。 | 保留原 key/DB，增量升级有备份机制，素材导入已有分阶段幂等恢复。 | 自动保存不等同多标签实时协同；当前显式冲突/锁服务不能推导出 CRDT 或云同步。 |
| Workflow Definition | `WorkflowDefinition` 当前为 `nodes[{id,type,parameters}]`、`edges[{id,from,to}]`、revision；`WorkflowService` 保存 revision 并验证重复 ID、端点与 DAG。 | 本地定义 CRUD、revision、归档、Execution snapshot。 | edge 无 port/relationType，节点参数无 Registry schema；没有条件执行器或任意插件执行协议。 |
| Workflow Execution | Local `workflow-service.ts` 的 `start/advanceNode/control` 创建 `WorkflowExecution`、`WorkflowNodeRun`，生成不可变 definition/context 快照，绑定 TaskRun，执行依赖前置校验，支持暂停/继续/取消、review 与恢复日志。`workflow-repository.ts` 检查环和状态迁移。 | 作为 Local Mock Workflow Runtime；复用操作 Journal、幂等 key、revision 乐观并发、节点运行记录与恢复机制。 | Service 建立执行编排/状态，不是通用生产节点执行引擎；节点工作由调用方驱动，不能推断可执行任意 Node Registry。 |
| Task / TaskRun | `src/infrastructure/repository/domain.ts` 是权威状态、ArtifactRef、steps、logs、context/plan 快照；`TaskService` 提供计划确认、步骤、暂停/继续/取消、失败、重试与审批。 | 继续用同一个 TaskRun 串联一次 Workflow Execution；不要新增 P09 Run 实体。 | 当前 TaskStep 与 WorkflowNodeRun 是两种运行单位，不应合并；Server Agent Job 的 operational state 也不是 TaskRun 状态。 |
| Asset / Version / Material | `Asset`、不可变 `AssetVersion`、`AssetSpecification`、`MaterialRef`；Local 版本通过 MaterialStorage IndexedDB Blob；Canvas import 固定 MaterialRef，attachAsset 固定 Asset/Version；source lineage 结构化记录。 | 资产去重、版本比较/恢复选择、固定版本输入、私有存储端口、校验与恢复、Agent 结果 append version。 | 视频/音频/3D 的生产处理能力尚未建立；Server upload 可保存对象但不能据此宣称工作流媒体处理已具备。 |
| Agent/Provider | Browser `ProviderAdapter` 到服务端 `/api/ai/*` 代理；Server `TokenBoxAdapter` 保密调用，Invocation/Usage 记录；`AgentJobQueue` + `runner.ts` 有 lease、heartbeat、显式安全恢复。 | Server LLM / image 调用、TokenBox model Gateway、Tool Registry、资产规格与资产写入工具。 | Runner 是 Agent Plan/Tool Runtime，不是 Workflow Node Scheduler；待定请求转 outcome_unknown，不自动重放。 |
| Server API / PostgreSQL | API 由 `server/src/api/business-router.ts` 映射到 `ServerModeService`、PG Repository、授权/审计；迁移 001–016。详细列表见 [server-api-gap.md](server-api-gap.md)。 | Project/Canvas/Asset/Material/Workflow Definition/Task/Agent Runtime 的权限和持久化基础。 | Workflow execution create/advance、Review create/decision、Export binary generation/download 不构成闭环。 |
| 测试覆盖 | scripts 包含 Canvas C2/C3、F1 Workflow、P08 Agent Runtime、P08.5 C1–E browser/API/PG/service tests；文档见 `docs/audits/phase-04.5-F1/`、`phase-08-agent-orchestration/`、`phase-08.5-C4/`、`phase-08.5-E/`。 | 有可复用的契约、故障恢复、项目隔离、浏览器验证样例。 | 目前没有一个涵盖 Canvas → Server Workflow → AssetVersion → Review → binary Export 的 E2E 闭环；具体场景见 acceptance matrix。 |

## Persistence Schema / Project wiring

- Local Runtime entry is `src/app/bootstrap/runtime.ts:createRuntimeController()` → `createServiceLayer()` → `createFacades()`; `src/app/LocalWorkspace.tsx` composes `ServiceProvider → ProjectProvider → RecoveryProvider → ProjectGate → App`。`ProjectProvider` 通过同一个 Project/Asset Facade 读本地项目并以 `localStorage` 保存当前 Project ID；Canvas 页面经 `useCanvasController` 使用 Canvas Facade。Local Service Graph 和 Server API 是分开的运行组合，不会因字符串 ID 相同互读数据。
- IndexedDB `DATABASE_VERSION=5` (`src/infrastructure/database/database.ts`) 按版本创建 stores/indexes；open 前先验证并复制旧 schema，升级后验证新结构。IDB schema 是多领域 aggregate stores（Project/Canvas/Asset/Task/WorkflowExecution/Review/Export/Material/Operation 等），不是单独 Canvas Graph store。任何新 field/shape 改动仍需附兼容 migration/backup/recovery。
- PostgreSQL `server/src/persistence/postgres.ts:migratePostgres()` 遍历有序 SQL migration 文件，校验已执行文件 SHA-256、使用 advisory lock 并为每个新增版本运行事务；schema migrations 当前到 016 (`server/src/persistence/migrations/`). 已有迁移脚本/PG 集成报告在隔离测试库执行；不能把生产数据已迁移视为事实。
- `src/server-mode/ServerModeWorkspace.tsx`、`server/src/modules/server-mode/service.ts` 和 `server/src/api/business-router.ts` 是已存在的云端 UI/API 组合路径；当前仍与 Local `App/ProjectProvider` facade 组合分开。部分 domain API 接 PG repositories，Agent/Storage 通过专有 Server Service 进入。P09 不应把 Local Repository 实例直接切换为远端 fetch，而应复用既有清晰 Facade/DTO boundary。

## Canvas 交互与保存细节

`CanvasWorkspace` 的 `CanvasObjectView` 并非领域实体：映射器把位置、尺寸和 JSON content 转成 UI 字段；图像使用 MaterialStorage 生成临时预览 URL，持久化的是 `MaterialRef` 而非 `blob:` / `data:`。`CanvasService` 通过单一 Repository/Journaling 路径保存变化。多选/选择/Agent preview 及画布缩放、camera 当前包含 UI state；`CanvasDocument` 本身没有 viewport/groups/edges 字段。

对象层次里可见装饰线、容器与 canvas groups 时，应按各自渲染/交互代码确认其是否进入 Repository。没有 `CanvasObject` 或 Workflow edge 记录的数据不是可持久化的图关系。

## 现有测试与审计证据

- Canvas：`scripts/canvas-c2.test.mjs`、`canvas-c2-r1.test.mjs`、`canvas-c3.test.mjs`、`canvas-c3-r1.test.mjs`、`canvas-c3-r2.test.mjs` 与对应 `*-browser.mjs`；覆盖 Repository 持久化、材料引用、恢复、冲突和 UI 操作。
- Workflow：`scripts/f1-workflow.test.mjs` 与 `f1-workflow-browser.mjs`，覆盖 Definition revision、依赖 gate、审批恢复、失败重试和刷新浏览器路径；只验证 Local Mode。
- Agent：`scripts/p08-agent-runtime.test.mjs`、`e1-agent-service.test.mjs`、P08.5-D/E runtime/provider/asset API tests；真实 TokenBox 使用审计报告有单独注明的用户批准/费用边界。
- Server：`scripts/p085-c4-business.test.mjs`、`p085-d-agent-api.test.mjs`、`p085-d-asset-api.test.mjs`、`p085-e-storage.test.mjs` 以及 PostgreSQL/浏览器脚本。测试覆盖 API/PG 行为，但不覆盖生产部署的多进程 Worker、完整 Workflow 节点执行或 E2E 审核导出。

## 总判断

现在有可靠的领域 Service / Repository 和 Local Workflow Lifecycle，但没有“通用可视 Graph Runtime”；Server 有 Agent 异步执行，未有 Workflow Server Runtime。P09 首要工作是适配既有 Workflow 模型、补 Server 执行闭环和最小向后兼容定义版本，而不是先换 Canvas 框架。
