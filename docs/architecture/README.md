# FORGE AI 架构审查与演进方案

2026-12-01，两个画布入口已接入 Workflow 编辑准入与保存后刷新。两个入口的 Chrome 差分、调用方与独立复审范围见 [架构决策](inventory/workflow-canvas-refresh.md)。

2026-11-30治理增量：main fc7bc02已包含Item47/PR116与Item51/PR119。[Item52值比较解耦](inventory/19-value-identity.md)迁移14个实际消费模块、删除重复body及画布/Server的Local helper依赖，完成限定本地验证，等待独立复审；[任务池与当前证据](inventory/17-current-governance-evidence.md)保留Item43开放及暂停重复实验、Local退休否决和CI账务限制。本批不代表生产发布或全仓治理完成。
2026-11-30 工具治理增量：[checkpoint 执行上下文](inventory/20-phase09-checkpoint-context.md)修复同源码、不同 Node 测试选项仍复用旧成功的实证路径；不改变业务恢复、suite skip 或发布政策，等待独立复审。

应用发布、门禁、停机备份恢复与兼容回退见 [发布流程](release/workflow.md)，包含 Item48 R6 历史证据边界及仓库版验证限制。

## Production Plan V1.2（2026-11-27）

Production Verified / Known Issues。规划与普通画布对象共享选择及历史操作。删除与撤销重做通过服务端事务提交。Migration 049 保留规划 ID 和历史成果，并限制归档后的编辑与新模型派发。[生产验收及回滚记录](pp-v11/canvas-edit-acceptance.md)

## 工作区入口（2026-11-21）

应用入口统一加载 Server Mode，`/admin` 继续加载站点管理；旧 `mode=local`、`phase03` 和 `forge-reset` 查询参数不再打开浏览器 Demo 工作空间。产品侧的 Local Workspace 已删除，云端使用的画布、领域契约、API 客户端和共享组件继续保留；服务端身份、授权、存储与执行逻辑不变。IndexedDB/Mock runtime 仅作为回归测试和旧数据读取适配器保留，不能被产品入口挂载，也不与 Server Mode 双写。

Game Runtime 与 Sandbox 的当前能力审计、Web 2D 试点和实施门槛见 [首轮技术方案（待确认）](game-runtime-sandbox.md)。

> **状态补充（2026-11-11）：** 下方 2026-11-07 的“当前实现”和“目标结构”保留为历史审查快照。P08.5-A/B/C1/C2/C3/C4/E/D 已由产品负责人阶段验收；实现仍在本地集成候选中，尚未提交、推送或合并。当前代码能力、集成验证与未决的生产运维事项以 [P08.5 最终集成审计](../audits/phase-08.5-final/EXECUTION-STATE.md) 和各阶段报告为准。

## 项目永久删除

Owner 确认后，`DELETE /api/v1/projects/:id` 返回 `202`。项目列表通过 `deletionState` 提供当前状态。删除期间停止项目业务请求和新任务领取，后台等待运行中的任务及已签发上传链接退出可写期，再清理项目专属对象并提交数据库删除。对象存储失败自动重试，连续失败后由 Owner 重新提交。已有所有权转移记录的项目保留原有删除限制。

新版本需要先应用 `038_project_deletion.sql`。迁移器校验已应用的历史文件后，在 037 之后应用 038。旧的 036 仅为开发候选。迁移限定了项目清理事务可删除的不可变子记录，保留常规编辑、单项删除和安全审计的约束。站点管理员身份不授予项目删除权限。删除请求和执行结果写入安全审计，项目内执行及模型用量记录随项目删除。

## P08.5 当前架构状态（2026-11-11）

- **Server Mode:** C1 Session / CSRF 身份、C2 Membership / Role、C3 授权策略与资源归属检查、C4 已开放业务 API、E S3 兼容对象存储及 D 服务端 Agent Runtime 均已在工作区实现。用户认证与成员角色经 PostgreSQL 验证；素材对象使用私有 RustFS/S3 兼容端点；Agent 只执行版本化 Server Tool Registry 中受限操作。
- **领域接入范围:** Project、Canvas、Asset、Workflow、Task/Agent、Review 和 Export 已按当前已开放 API 接入 Server Repository；未开放的 API、未实现的对象/Agent 后台处理和正式生产存储配置不得视作已交付。
- **产品运行边界:** 产品只有 Server Mode；经会话、Membership 和项目作用域访问 PostgreSQL/RustFS。旧 IndexedDB、Local Service Graph 和 Mock Runtime 只保留在兼容与回归边界，不挂载到产品入口，不自动迁移、复制、双写或跨模式回读。共享的领域契约和画布视图继续复用，避免再维护第二套产品工作区。
- **数据库:** 新增迁移采用追加方式。当前隔离测试库已应用 001–016，所有迁移文件 SHA-256 与 PostgreSQL `schema_migrations` 记录一致；最终集成检查未连接生产数据库，未重置数据库。
- **保留的运行边界:** D Worker 是 API 进程内的单进程轮询器；生产多实例编排、指标与容量管理需要后续部署决策。E 的对象清理采用持久化恢复记录和显式处理，不包含后台 Worker。真实生产对象存储供应商和凭据未配置。
- **设计契约:** ADR-001 采用逐领域窄 Port、Local/Server Adapter 与明确 Composition Root；ADR-002 以版本化 Server Tool Registry 增量扩展工具，不修改冻结的 P08 工具合同。详情见 [Storage Abstraction](phase-08.5/STORAGE-ABSTRACTION.md)、[ADR-001](phase-08.5/ADR-001-FINAL.md) 与 [ADR-002](phase-08.5/ADR-002-SERVER-AGENT-TOOL-EXTENSIONS.md)。

以上状态是当前实现摘要；下方 2026-11-07 的历史审查内容未被改写。

> P05 的实际任务执行模型与旧数据兼容说明见 [Task / Run / Workflow 执行架构](p05-task-run-workflow.md)；P07 TokenBox Gateway 接入与验证见 [P07 报告](p07-tokenbox-integration.md)；P08 Agent Runtime 扩展提议见 [ADR 14（待批准）](14-p08-agent-orchestration-adr.md)。以下 2026-11-07 审查保留为历史基线，提案不代表当前实现。

审查日期：2026-11-07。本文的目标模型为**待确认提案**，不是当前数据格式；不直接修改运行时结构或迁移用户数据。

## 当前实现

- React 19、TypeScript 5.7、Vite 6、Tailwind CSS 4，npm 锁文件；`npm run build` 执行 `tsc -b` 与 Vite 构建。`components.json` 配置 shadcn New York，已有 Button 和 Radix Select；样式主要在全局 CSS 与画布 CSS。
- （历史快照）旧 `src/App.tsx` 曾包含 hash 导航、项目和资产 mock、状态与页面；该本地 Demo 入口已移除，当前入口见 `src/main.tsx` 与 `src/server-mode/`。
- `CanvasWorkspace.tsx` 以 DOM 元素渲染对象、CSS transform 控制视口，`DotMatrix.tsx` 用 HTML Canvas 绘制网格。React state/ref 保存对象、选择、相机和有限撤销历史；支持移动、缩放、复制、删除、排序、文本、添加资产、模拟生成、Agent 排列预览及保存到资产。装饰连线并非可编辑的连接数据。视觉上是可平移缩放的工作区，不能据此认定已验证无限规模性能。
- `forge-demo-data-v1` 保存项目、资产和导出记录；`forge-current-project` 保存当前项目；`forge-canvas-v1-{projectId}` 保存对象数组；`forge-workflow-{projectId}` 只保存输出数量；读取旧 `forge-home-drafts`。画布视口、撤销栈和 workflow 执行计数在内存中。JSON 读取只做部分形状检查，写入未处理配额/禁用错误；没有备份、版本迁移、跨设备同步或并发控制。
- mock 数据、业务计算、模拟执行与 JSX 集中在 `App.tsx`、`CanvasWorkspace.tsx`。资产类型是本地 `Asset`/`Version`，没有独立规格与文件版本模型；Workflow 是静态展示和会话计数，不是执行引擎。导出只生成记录，不生成真实文件。没有模型 API、后端或环境变量读取；字体通过 Google Fonts 加载，离线可用性依赖回退字体。
- 修改前无 ESLint、测试脚本、CI 或文档；严格 TypeScript 构建已配置。详见仓库脚本与 CI，实际结果以本次交付报告为准。

## 问题与优先级

| 优先级 | 问题 / 风险 | 建议 |
| --- | --- | --- |
| P0 | localStorage 数据校验不完整，错误或未来格式变化可能丢失/覆盖数据；存储失败未提示 | 先加关键路径和坏数据恢复验证；迁移前备份、版本化、校验和回滚，绝不静默覆盖 |
| P1 | 页面、mock、状态与操作耦合，画布数据与视图逻辑同处一组件 | 在不改数据语义前提下逐步提取 mock 与纯函数；接口在真实需求出现时引入 |
| P1 | 缺少自动化交互测试；画布大规模性能、键盘与移动端行为尚未系统验证 | 建立少量覆盖项目切换、画布编辑刷新、保存资产及撤销的回归测试，手工验证可访问性 |
| P1 | 当前视觉 token 与指定品牌色不同，中文当前为 Noto Sans SC，非 PingFang SC | 保持当前界面；设计评审后分阶段统一 token 与字体，避免视觉回归 |
| P2 | 画布连线、视口、资产与 workflow 缺少稳定数据契约；mock 执行不具备真实语义 | 先评审下列模型，之后设计兼容映射和校验；不把模拟成功当作真实成功 |
| P2 | 本地设计素材体积较大，参考截图许可与可发布性未核实 | 明确许可与纳入范围，生产文件使用对象存储 |

## 目标结构与依赖

当前规模小，暂保留单应用，避免为了目录搬迁而增加成本。模块稳定、出现独立消费方或实际后端时，再渐进迁移：

```text
apps/web/                 # 现有 Web 应用（未来迁移）
apps/api/                 # 按需创建，保管凭据、执行任务
packages/ui/              # shadcn 基础组件和令牌
packages/canvas/          # 文档、编辑与渲染
packages/editor/          # 资产编辑
packages/agent/           # 意图、建议与工具调用契约
packages/workflow/        # 定义和运行契约
packages/asset/           # 资产规格及版本契约
packages/shared/          # 最小共享类型和工具
packages/config/          # 真正共享时再创建
docs/architecture/ docs/design-system/ docs/roadmap/
.github/workflows/
```

建议依赖方向：Web 组合 UI、Canvas、Editor、Agent、Workflow、Asset；各领域依赖共享的基础类型，不互相依赖具体实现。Canvas 输出可序列化文档及用户意图，资产/工作流通过 ID 和明确 DTO 关联；Agent 提供建议，应用层负责确认和协调。UI 不直接请求第三方模型，Canvas 不依赖供应商；服务端按需实现 Provider 适配器，mock 与真实实现遵循同一最小接口。密钥只在服务端；不将配置与执行状态混合，不引入循环依赖或提前搭建复杂框架。

## 数据模型提案

以下 TypeScript 是讨论用的 JSON 形状，不是运行代码。ID 为字符串，时间为 ISO 8601，坐标为画布世界坐标，`schemaVersion` 用于数据格式迁移；记录版本标识与 schema 版本不同。所有扩展值都必须可 JSON 序列化，禁止组件、函数、DOM、Blob 和运行时句柄。校验、未知类型处理及迁移须在实现前明确。

```ts
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Id = string
type FileRef = { id: Id; uri: string; mediaType: string; checksum?: string; sizeBytes?: number }

type CanvasDocument = {
  id: Id; projectId: Id; schemaVersion: number; revision: number
  nodes: CanvasNode[]; edges: CanvasEdge[]
  viewport: { x: number; y: number; zoom: number }
  updatedAt: string
}
type CanvasNode = {
  id: Id; type: string // 例如 image、text、asset-ref、workflow-ref
  position: { x: number; y: number }; size: { width: number; height: number }
  properties: { [key: string]: Json } // 按 type 验证，资产和流程以 ID 引用
}
type CanvasEdge = {
  id: Id; source: { nodeId: Id; port?: string }; target: { nodeId: Id; port?: string }
  type?: string; properties?: { [key: string]: Json }
}

type WorkflowDefinition = {
  id: Id; projectId: Id; schemaVersion: number; revision: number; name: string
  nodes: WorkflowNode[]; connections: WorkflowConnection[]
  inputs: WorkflowPort[]; outputs: WorkflowPort[]
}
type WorkflowPort = { id: Id; name: string; dataType: string; required?: boolean }
type WorkflowNode = {
  id: Id; type: string; config: { [key: string]: Json }
  inputs: WorkflowPort[]; outputs: WorkflowPort[]
}
type WorkflowConnection = { id: Id; from: { nodeId: Id; portId: Id }; to: { nodeId: Id; portId: Id } }
type RunStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled'
type WorkflowRun = {
  id: Id; workflowId: Id; definitionRevision: number; status: RunStatus
  inputs: { [key: string]: Json }; outputs?: { [key: string]: Json }
  startedAt?: string; finishedAt?: string; nodeRuns: NodeRun[]
}
type NodeRun = {
  nodeId: Id; status: RunStatus; attempt: number; externalTaskId?: string
  outputs?: { [key: string]: Json }; error?: string
  logs: { at: string; level: 'info' | 'warn' | 'error'; message: string }[]
}

type AssetSpecification = {
  assetId: Id; projectId: Id; assetType: string; versionId: Id
  specification: { [key: string]: Json }; source: { kind: string; referenceId?: Id; description?: string }
  relatedTaskId?: Id; fileReferences: FileRef[]; metadata: { [key: string]: Json }
  exportFormats: string[]; schemaVersion: number; createdAt: string
}
```

文档只包含值与引用，渲染器按节点 `type` 映射组件，运行时选择、拖拽与撤销不写入文档。序列化用 JSON，反序列化先验证版本、有限数字、ID 唯一性及引用完整性，再迁移或拒绝并保留原始数据；未知节点应可保留原始字段以便往返。初期 Canvas 旧数组可映射为节点、空 edges 和默认 viewport；当前 group、caption、opacity、image、text、result、source 均需显式映射并验证，不能把静态装饰连线误认为真实连线。先备份旧 key，验证转换与回滚后才可切换写入，具体策略待确认。

Workflow Definition 是可版本化配置；Run 引用确定的定义 revision，节点执行结果、日志、异步任务 ID 和重试次数属于运行记录。实现时应固定运行时定义快照或保证 revision 可回读；日志避免包含密钥。AssetSpecification 记录某资产版本的规格和文件引用，文件内容存储在外部，版本不可变性、比较语义与导出实际格式在落地时确定。

示例 mock（仅展示引用关系）：

```json
{"assetId":"guard","projectId":"ashfall","assetType":"character","versionId":"guard-v3","specification":{"style":"dark fantasy"},"source":{"kind":"demo","description":"canvas result"},"relatedTaskId":"demo-task-003","fileReferences":[{"id":"guard-image","uri":"/assets/concept/guard.png","mediaType":"image/png"}],"metadata":{},"exportFormats":["png"],"schemaVersion":1,"createdAt":"2026-11-07T00:00:00Z"}
```

## 视觉与工程约束

品牌基准：Graphite Black `#0B0F14`、Carbon Panel `#141B22`、Forge Orange `#F08A3C`、Digital Cyan `#39C6D6`、Creative Violet `#9476F6`；英文/数字 Oxanium，中文 PingFang SC，渐变 `linear-gradient(115deg, #F08A3C 0%, #D58B79 36%, #8DA9B1 68%, #39C6D6 100%)`。这与当前实现部分不同，不应未经视觉确认直接替换现有样式。以后分离基础 token、shadcn 通用组件和业务组件，保持现有页面及交互。

首次审查时没有 `.git`，因此当时无历史或 remote 可审查；无法证明项目此前其他位置的历史无泄漏。当前工作区针对常见密钥格式和证书文件名作有限扫描，未发现匹配；不等同完整安全审计，二进制素材及所有可能凭据未穷举。初始化或上传前逐项检查暂存内容、素材版权及真实数据，并使用专业秘密扫描工具；发现泄露先撤销/轮换凭据，再按影响范围清理历史，历史清理不替代轮换。`public/assets/` 是本地演示素材，按本次仓库整理要求不纳入 Git；克隆后需要另行提供才能完整显示界面图片与品牌标识。其他大体积设计素材默认忽略。

建议小团队以 `main` 为稳定分支、短期 `feature/*` 分支和 PR/CI 为主；待确有并行集成或发布隔离需求再设长期 `dev`。未经授权不公开或推送。未来生产素材采用对象存储，而非直接入 Git。

补充画布和工作流 mock 结构（尚未接入原型）：

```json
{"id":"canvas-1","projectId":"ashfall","schemaVersion":1,"revision":1,"nodes":[{"id":"node-1","type":"asset-ref","position":{"x":100,"y":80},"size":{"width":180,"height":150},"properties":{"assetId":"guard","versionId":"guard-v3"}}],"edges":[],"viewport":{"x":0,"y":0,"zoom":1},"updatedAt":"2026-11-07T00:00:00Z"}
```

```json
{"definition":{"id":"workflow-1","projectId":"ashfall","schemaVersion":1,"revision":1,"name":"演示流程","nodes":[{"id":"generate","type":"demo-generate","config":{"count":4},"inputs":[],"outputs":[{"id":"result","name":"结果","dataType":"asset-ref"}]}],"connections":[],"inputs":[],"outputs":[]},"run":{"id":"run-1","workflowId":"workflow-1","definitionRevision":1,"status":"pending","inputs":{},"nodeRuns":[{"nodeId":"generate","status":"pending","attempt":0,"logs":[]}]}}
```

当前依赖审计：2026-11-07 `npm audit` 报告 10 个 moderate 条目，均由开发工具链的 minimatch 依赖传播，涉及 glob 模式拒绝服务；`npm audit --omit=dev` 报告 0 个漏洞。`npm audit fix` 未能在现有版本范围内修复；不强制降级工具链，后续应跟踪上游修复并验证兼容性。

## 本次验证

2026-11-07 在 Node.js 24.18.0、npm 11.16.0 下执行 `npm ci`、`npm run typecheck`、`npm run lint` 和 `npm run build`，均通过。项目尚无自动化测试套件，未执行测试；也未进行浏览器交互回归。GitHub Actions 文件已准备，但由于尚无 Git 仓库和远程，未在 GitHub 上运行。
