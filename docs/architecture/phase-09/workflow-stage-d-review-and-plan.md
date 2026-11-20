# FORGE AI｜Workflow 阶段 D 功能审查与实施规划

2026-11-20 · 方案 B · C 阶段状态沿用 `Completed with Known Issues` · D 待产品确认

## 1. 当前 Workflow 功能全景

**已有单画布 Text 创作闭环，项目级基础闭环仍缺一段。** 同一个画布上可以用正式表单创建和保存流程，也可以用 Input / Output 卡执行、迭代、分支、查看历史和保存资产。保存为 Definition 并放置到画布的机制也已存在。复用已经启用托管 Output 的流程时，放置可以成功，但新节点没有可执行的 Output 实例。Image 创作链路具备代码与隔离测试，本轮在 Mac 验证到上传、替换、选资产及定版预览，真实图片执行和旧落图仍待目标 Linux 环境复验。

| 创作步骤 | 当前入口与边界 |
| --- | --- |
| 创建、编辑 | 项目 Workflow 管理中心与普通画布共享 `WorkflowDefinitionEditor`。画布也可直接添加 Text / Image Input、Output。旧固定落图流程保留 `CanvasWorkflowAuthoring` 的受限编辑入口。 |
| 保存 | 项目中心保存版本化 Definition，画布编辑器可显式保存到当前画布。后台以项目、Definition ID、revision 和节点 ID 约束绑定。 |
| 复用 | 项目画布的 Workflow 库支持拖放与运行前放置。普通 V2 流程已走通；已登记托管 Output 的流程复用存在断点。 |
| 执行 | 普通图走正式预检与 Workflow Run。托管 Output 从卡片发起单 Output 命令，复用同一 Scheduler、Provider Adapter、Run、Attempt 与 Slot。 |
| 持续迭代 | B 在原 Output 增加历史版本，D 创建独立 Output。运行冻结上游输入，用户可选择历史版本并主动重新执行下游。 |
| 管理结果 | Output 当前值和历史、项目 Run 详情、Slot 与主动提升为 Asset 均有现有入口。旧无 Slot Attempt 的展示、跨 Run 来源展示仍有局部缺口。 |

服务端项目能力以上述正式路径为准。架构目录里的 localStorage 原型和待批准的设计提议属于其他基线。本轮以任务列出的 A/B/C 规则为对照，代码和本次复测决定状态。入口与边界见 [架构索引](../README.md)、[Workflow 管理](../../../src/server-mode/WorkflowManagement.tsx)、[项目画布](../../../src/server-mode/ServerModeWorkspace.tsx)、[执行 API](../../../server/src/modules/workflow-runtime/api.ts)。

## 2. 已完成能力清单

- 项目内新建、命名、搜索与翻页、查看 Definition 和版本历史、编辑及软归档。独立的普通 V2 Definition 有受控复制与放置。项目中心保存新 revision 后，其他画布继续绑定原版，历史 Run 按原快照读取。
- Text / Image Input 有分类型保存、图片上传及替换、现有资产选择、定版引用。类型切换保留独立值。旧不兼容连线可在草稿提示下保留供修复，新增错配和执行错配受严格校验。
- 托管 Output 在首次成功前可选类型，成功提交后锁定，失败或取消保留既有结果。当前版本、历史版本、B 原位迭代、D 独立分支、用户主动重跑与 Text 结果提升资产已通过隔离验证。
- 画布支持四向锚点及横向、纵向、混合连接。节点移动和缩放只重算几何，逻辑连接仍以节点和端口 ID 为准。画布刷新后可恢复绑定、历史及当前选择。
- 普通 Workflow 与托管 Output 共享正式执行器。固定快照、角色约束、幂等提交、取消、租约恢复与已发布结果的安全收尾均有实现和测试。未知外部派发结果会暂停，避免重复生成。
- Run 详情提供节点状态、错误分类、进度与结果；结果保存为资产带固定版本与来源记录。本轮核实了服务端 Text Promotion，真实 Image Promotion 与目标 Worker 待隔离复验。

## 3. 表单式 Workflow 编辑器专项审查

| 问题 | 核查结果 | 代码证据 |
| --- | --- | --- |
| 已有双栏与节点联动？ | 左侧为节点和流程预览，右侧展开所选节点并保留其他节点摘要。点击节点同步 inspector。当前按 DAG 分层布置，分支可并排，用户设想的严格从上到下排序还有差异。无额外底部节点列表。 | `WorkflowDefinitionEditor.tsx` 的 `DraftGraph`、`activeNode`、`inspector`（112、417、662–698）；`workflow-editor-graph.tsx` 的 `layoutWorkflowGraph`（38） |
| 哪些配置是真实逻辑？ | 节点类型、名称、参数、文本/提示词、模型与部分图像分辨率、逻辑连线、Output 声明名称均有真实草稿和保存。端口由 manifest 决定，表单展示方向、类型、必填与连接。Video / File 是只可预览的 Input 选项，会阻止保存。 | `src/server-mode/WorkflowDefinitionEditor.tsx` 的 `changeNodeType`、`changeInputMode`、`setParam`、`markWorkflowOutput`（467、499–545、718–845） |
| 节点编辑是否自动保存？ | 即时写入当前页面草稿，切换节点原值仍在。刷新或离开后的草稿恢复未实现，显式保存 Workflow 才写 Definition；主动取消未保存编辑会确认，409 会保留当前草稿并提示重读。 | `src/server-mode/WorkflowDefinitionEditor.tsx` 的 `updateInput`、`save`、`requestCancel`（542、582–625） |
| 能真正保存并应用？ | 项目中心 POST/PATCH Definition，画布入口以当前 Canvas revision 调用项目画布的 Workflow 写入；同一组件提交 nodes、edges 和可选 `workflowOutputs`，服务端继续验证并持久化版本。普通流程可以复用。托管 Output 借用此表单时有实例初始化和 manifest 一致性缺口。 | `src/server-mode/{WorkflowManagement.tsx:351,CanvasWorkflowEditorButton.tsx:54,WorkflowDefinitionEditor.tsx:582}`；`server/src/api/business-router.ts:1033` 起的 Definition 写路由及画布 Workflow 写路由 |
| 合同和执行顺序？ | 正式表单与画布使用同一个 V2 节点合同，普通节点和托管 Output 的可执行 manifest 精确到 registry 版本。拖动互换只写 `swaps`，该状态不进入 dirty 判断及保存请求，重开会丢失。调度按 Data/Dependency DAG；根或并行节点仍可并发。 | `src/server-mode/WorkflowDefinitionEditor.tsx:225,381,598,670`；`src/infrastructure/repository/workflow-graph.ts` 的 `resolveWorkflowDependencies`；`server/src/modules/workflow-runtime/scheduler.ts` 的节点调度 |
| 节点复制与版本隔离？ | 节点复制生成 UUID，保留配置，边及端口声明留给原节点。已托管节点的复制保留 registry 签名，当前放置路径会漏建实例。已应用画布正常保持旧版；从画布显式保存只重绑当前目标画布。已有升级机制能重绑已有节点，缺节点会拒绝，新增拓扑/实例有限制。 | `src/server-mode/WorkflowDefinitionEditor.tsx:668,744`；`src/infrastructure/repository/workflow-binding.ts` 的 `previewWorkflowBindingUpgrade`；`server/src/modules/workflow-runtime/canvas-authoring.ts` 的 `placeImageWorkflow` |

**交互审查。** 保留现有 Industrial Creative、双栏及 Button / Select / Radix Dialog。代码已有焦点回退、取消确认、键盘端口操作、窄屏堆叠与减少动效。节点拖动排序主要依赖指针，相关能力保留为预览层。使用现有状态区域就地显示关键保存/执行错误，避免增加说明页、小标签或节点列表。W01、W02 和 C 的 Chrome 验证覆盖了普通画布表单或结果在桌面和 390px 的部分路径；项目中心表单的完整键盘流、纯视觉对比度与排序没有端到端证据。旧 D02 Chrome helper 依赖已更换的控件和文案，其结果不作为本次验收证据。见 [编辑器](../../../src/server-mode/WorkflowDefinitionEditor.tsx)、[样式](../../../src/server-mode/workflow-management.css)、[设计系统](../../design-system/README.md)、[旧辅助脚本](../../../scripts/lib/d02-management-chrome.mjs)。

## 4. A/B/C 规则与复测

| 阶段 | 已核实 | 仍有限制 |
| --- | --- | --- |
| A · 架构 | 项目隔离、V2 manifest 校验、固定 revision、正式 Scheduler/Adapter 和 Slot。画布负责用户意图与呈现，服务端执行模型请求。 | 复用与表单保存时，Definition、Canvas Binding 和托管 Output 实例的边界未处处一致。 |
| B · Output 核心 | Text 首次成功才锁定、历史不可变、当前值持久化、B/D、固定输入、失败/取消、幂等和 Slot 发布后恢复。旧普通 Text Workflow 仍可执行。 | Image 固定 AssetVersion、Image 作为精确基准 Slot、旧 `output.canvas@1` 媒体落图三条需要 Linux 媒体隔离。旧 registry Worker 能领作业但无法执行新版 binding。 |
| C · 画布交互 | Text/Image 选择及内容切回，图片上传/替换/已有资产，横纵/混合锚点，多 Input、移动不改关系，历史采用/持久化、刷新、390px、手动重跑。更换上游托管结果后显示提示。 | 普通固定 Input 编辑仍可能不提示。已应用托管流程的再次放置断开执行。W03 窄屏资产预览关闭超时。 |

**本次验证口径。** 使用当前 dirty tree 的临时副本、空白 loopback PostgreSQL 16、Chrome、合成数据与桩 Provider，未加载私有配置或调用真实模型。本轮没有修改仓库测试。为确认缺口，额外在临时副本复用既有 fixture 做定向探查。通过结果反映所覆盖的行为。

| 检查 | 本次结果 |
| --- | --- |
| 工程检查 | `npm run typecheck`、`npm run lint`、`npm run build` 均通过。 |
| 合同、调度和管理 | PostgreSQL 目标集先通过 266 项，4 项因 fixture 固定要求端口 54330 在入口退出。另起隔离固定端口后，把这 4 项及其子测试、D02 管理、D1 旧读兼容合跑，共 42 项通过，0 失败。涵盖 manifest/逻辑连接/绑定、历史、普通 Run、Worker、权限、取消与恢复。 |
| 阶段 B | `scripts/workflow-canvas-output-b.test.mjs` 6 通过、3 跳过。跳过的是依赖真 Linux cgroup v2 的两项图片场景和旧媒体落图。 |
| 阶段 C | `scripts/workflow-canvas-output-c-browser.test.mjs` 2 通过、0 跳过。Image 在该 fixture 只走配置、上传和预览，fixture 会拒绝 Image Provider 派发。 |
| W01 / W02 / W03 | W01、W02 普通画布/私有草稿与 Chrome 子路径通过。W02 独立的对象存储上传子项未配置 S3，跳过。W03 Text Promotion API 通过，Chrome 1440px 路径完成，390px 在关闭资产 Material 预览时超时。单独新库重跑仍在同一步失败。另一次在临时 fixture 增加点击前后命中采样后，390px 实际鼠标关闭与返回画布均成功，根因尚未确立。 |
| 定向缺口 | 同项目第二个画布与同画布复制各返回放置 200、绑定节点已创建，目标 Definition 的 Output 实例为空，普通执行返回 422 `OUTPUT_COMMAND_REQUIRED`。原结果历史仍在。固定 Text Input 编辑后 `sourcesUpdated=false`，手动执行用新文本。具备分辨率 capability 的 Image fixture 复现了表单选取普通 manifest 后对已绑定 managed 节点的保存被拒，原 Definition 保留。后者仅验证编辑与合同，无图片派发。 |

全仓 `npm test`、真实模型、目标 Linux 媒体与生产数据未在本轮验证。对应证据见 [B 测试](../../../scripts/workflow-canvas-output-b.test.mjs)、[C 测试](../../../scripts/workflow-canvas-output-c-browser.test.mjs)、[D02 管理](../../../scripts/d02-management.test.mjs)、[固定端口 fixture](../../../scripts/lib/p09-c02-03-fixture.mjs)、[W03 浏览器断言](../../../scripts/w03-output-promotion.test.mjs)。

## 5. 功能差异矩阵

状态反映已核实的可用范围。媒体链路的集成证据单独标明。

| 编号 | 功能 | 当前实现 | 代码证据 | 状态 | 用户影响 | 建议 |
| --- | --- | --- | --- | --- | --- | --- |
| M01 | 创建、命名、保存 | 项目新建、画布新建和直接添加节点具备正式写入；显式保存带 revision | `src/server-mode/WorkflowManagement.tsx` 的 `finish`、创建分支；`src/server-mode/WorkflowDefinitionEditor.tsx` 的 `save`；`server/src/modules/server-mode/service.ts` 的 `saveWorkflowDefinition` | 已完成 | 可持久化并重开 | 保留入口 |
| M02 | Workflow 描述 | Definition / 保存表单只有名称和图配置 | `src/infrastructure/repository/domain.ts` 的 `WorkflowDefinitionV2`；`src/server-mode/WorkflowDefinitionEditor.tsx` 的 `nameField` | 未实现 | 库内主要靠名称识别 | P2 |
| M03 | 项目列表、详情与版本 | 搜索、分页、图预览、已用画布、历史 revision 与 Run | `src/server-mode/WorkflowManagement.tsx` 的 `WorkflowManagement`；`server/src/modules/workflow-runtime/management.ts` 的 `listManagedWorkflows`、`listManagedRevisions`、`managedCanvasLocations` | 已完成 | 从项目管理并定位流程 | 无需新增管理入口 |
| M04 | 编辑与删除 | 正式版本编辑，普通列表删除走软归档；旧固定落图流程有画布侧受限编辑 | `src/server-mode/WorkflowManagement.tsx` 的 `canEditGraph`、`confirmDelete`；`src/server-mode/CanvasWorkflowAuthoring.tsx`；`server/src/api/business-router.ts` 的 archive 路由 | 已完成 | 归档会停止新 Run，确认框已告知 | 保留；语义待确认 |
| M05 | Workflow 复制 | 普通配置副本；通用复制拒绝活动图片/旧写回节点，剥离备用图和白名单外参数；放置副本路径不同 | `server/src/modules/workflow-runtime/management.ts` 的 `workflowCopyInput`；`server/src/api/business-router.ts:603,1013` | 部分完成 | 有些流程无法从列表一键复制，复制入口结果有差别 | P1 只做明确边界，固定图策略先确认 |
| M06 | 应用已有流程到画布 | 普通 V2 拖入/按需放置可执行；托管 Output 放置只创绑定对象 | `src/server-mode/ServerModeWorkspace.tsx` 的 `CloudCanvas` 放置操作；`server/src/modules/workflow-runtime/canvas-authoring.ts` 的 `placeImageWorkflow`；`src/components/canvas/CanvasWorkspace.tsx:660`；`server/src/modules/workflow-runtime/api.ts` 的 `prepare` | 存在冲突 | 看似放置成功，目标 Output 无法生成 | P0，同事务初始化 |
| M07 | 已应用版本隔离与升级 | 项目保存创建 head，已应用版固定。显式升级能重绑同拓扑对象；新增/缺失节点有边界 | `src/infrastructure/repository/workflow-binding.ts` 的 `previewWorkflowBindingUpgrade`；`server/src/modules/server-mode/service.ts` 的 `commitCanvasBindingRevisionUpgrade`；`src/components/canvas/WorkflowConnections.tsx` 的升级操作 | 已完成 | 编辑可保留运行中的旧流程与 Run | 保留固定版策略，拓扑升级另确认 |
| F01 | 双栏选择、节点配置 | 左侧图与右侧 inspector 同步，真实配置入草稿；无额外底部列表 | `src/server-mode/WorkflowDefinitionEditor.tsx` 的 `DraftGraph`、`activeNode`、`inspector` | 已完成 | 可以编辑已有节点 | 复用现有组件 |
| F02 | 节点编辑草稿自动保存 | 同会话的状态即时保存，显式提交后才生成 Definition revision | `src/server-mode/WorkflowDefinitionEditor.tsx` 的 `updateInput`、`save`、`requestCancel` | 部分完成 | 切节点保留，刷新会丢失未提交草稿 | P2，先确认是否需要跨刷新持久草稿 |
| F03 | 节点排序 | 左图会话内布局互换，保存没有序列；执行由 DAG 控制 | `src/server-mode/WorkflowDefinitionEditor.tsx` 的 `onSwap`、`changed`、`save`；`src/server-mode/workflow-editor-graph.tsx` 的 `layoutWorkflowGraph`；`src/infrastructure/repository/workflow-graph.ts` 的 `resolveWorkflowDependencies` | 部分完成 | 重开布局复原，拖动无法改变依赖 | P2，视觉持久化需单独确认 |
| F04 | 节点复制 | 独立 UUID，复制节点配置；托管签名保留但缺实例 | `src/server-mode/WorkflowDefinitionEditor.tsx` 的 `insertNode` 和两个复制操作；`server/src/modules/workflow-runtime/canvas-authoring.ts` 的 `placeImageWorkflow` | 部分完成 | 普通配置可复用，托管副本可能无法运行 | 并入 M06 |
| N01 | 节点类型、注册、输入输出合同 | manifest 带 type/schema/registry 与端口，注册和执行能力按版本匹配 | `src/infrastructure/repository/workflow-node-registry.ts` 的 `createNodeRegistry`；`server/src/modules/workflow-runtime/d2-text.ts` 的 `createD2TextRuntime`；`server/src/modules/workflow-runtime/executor.ts` 的 `NodeExecutorRegistry.resolve` | 已完成 | 已支持节点按真实合同执行 | 继续复用 manifest |
| N02 | 提示词、模型、分辨率及托管绑定 | 常规字段可配置；视觉 inspector 按同类型和 Schema 查首个分辨率 manifest，可将托管 Image 签名改成普通签名；普通类型选择与托管锁定也分离 | `src/server-mode/WorkflowDefinitionEditor.tsx` 的 `updateResolution`、`changeNodeType`；`server/src/modules/workflow-runtime/d2-text.ts:139`；`server/src/persistence/migrations/034_workflow_canvas_outputs.sql` 的绑定约束 | 存在冲突 | 正常编辑动作可能被保存拒绝；项目 head 可与实例规则分流 | P0，复用托管合同 |
| N03 | 多输入、多输出 | Text prompt 与特定版本参考端口支持多值；manifest 可声明多个端口和 Slot。一个托管实例有一个固定结果端口，Definition 可声明多个已有端口作为 Workflow 输出 | `src/infrastructure/repository/workflow-graph.ts` 的 `validateWorkflowGraph`；`server/src/modules/workflow-runtime/canvas-output-inputs.ts` 的 `frozenOutputValues`；`server/src/modules/workflow-runtime/outputs.ts` 的 `createOutputManifest`；`src/server-mode/WorkflowDefinitionEditor.tsx` 的 `markWorkflowOutput` | 已完成 | 可使用现有多输入和多结果能力 | 保持已注册能力 |
| I01 | 主动选 Text/Image，文本保存和类型切换 | 卡片和表单支持选择，独立值可切回；保留已有不兼容边供修复，启动仍会校验 | `src/components/canvas/CanvasWorkflowInputCard.tsx` 的 `saveText`、`switchMode`；`src/server-mode/workflow-input-draft.ts` 的 `switchInputSource`；`src/infrastructure/repository/workflow-graph.ts` 的 `validateCanvasInputDraft` | 已完成 | 不会因切换清空值 | 保留 |
| I02 | Image 上传、替换、AssetVersion | 表单和卡片使用项目级上传/资产服务，保存明确的 assetId/versionId | `src/components/canvas/CanvasWorkflowInputCard.tsx` 的 `sendImage`、`selectAsset`；`src/server-mode/WorkflowInputFields.tsx` 的 `ImageInput`；`src/app/service-access/workflow-input-image.ts` 的 `uploadWorkflowInputImage` | 已完成 | 能复用项目图片并切回原值 | 不新增资产管理 |
| O01 | 首次选择、成功锁定、失败/取消 | 支持类型设置，首个成功结果发布时建立当前值并锁定；取消/失败不替换既有结果 | `server/src/modules/workflow-runtime/canvas-output-authoring.ts` 的 `changeType`；`server/src/modules/workflow-runtime/canvas-output-repository.ts` 的 `publish`；`server/src/modules/workflow-runtime/state.ts` 的事务完成路径 | 已完成 | 成功后稳定端口类型和下游语义 | 保留 |
| O02 | 结果历史与当前值 | 追加不可变关联，带 selectionRevision 采用历史，刷新后恢复 | `server/src/modules/workflow-runtime/canvas-output-repository.ts` 的 `history`、`select`、`publish`；`src/components/canvas/CanvasManagedOutput.tsx` 的历史对话框 | 已完成 | 可回看并采用历史结果 | 保留 |
| O03 | B 迭代与 D 分支 | B 保留原实例，D 新节点、实例和数据边，生成使用所选固定基准、指令 | `src/components/canvas/CanvasManagedOutput.tsx` 的 `run`；`server/src/modules/workflow-runtime/canvas-output-authoring.ts` 的 `branch`；`server/src/modules/workflow-runtime/api.ts` 的 `createCanvasOutputExecution` | 已完成 | 可安全继续创作；Text 已复测 | 真实 Image 基线补验 |
| C01 | 四向 Handle 与固定逻辑端口 | 四向视觉锚点，水平/垂直/混合，位置重新计算，ID 不随移动变化 | `src/components/canvas/workflow-connection-geometry.ts` 的 `connectionAnchor`、`connectionAnchors`；`src/components/canvas/WorkflowConnections.tsx`；`src/services/workflow/canvas-connections.ts` 的连接协调器 | 已完成 | 多方向布局与移动不伤连线 | 不改几何与 DAG |
| C02 | 上游提示、主动重跑 | 选择不同上游 Output Slot 会提示；固定 Input 文本的编辑已复现漏报，资产/画布来源与相关边也被当前比较逻辑跳过 | `server/src/modules/workflow-runtime/canvas-output-inputs.ts` 的 `frozenOutputSourcesUpdated`；`server/src/modules/workflow-runtime/canvas-output-authoring.ts` 的 `describe`；`src/components/canvas/CanvasManagedOutput.tsx` 的 `run` | 部分完成 | 用户可能误以为结果已对应新输入 | P0，补现有提示的覆盖 |
| C03 | 刷新及重开 | 服务端固定绑定、选择/结果，浏览器重新载入即回读；保留旧 UI 恢复机制 | `src/server-mode/useProjectWorkflowNodes.ts` 的 `reload`；`src/services/workflow/canvas-connections.ts` 的 `browserConnectionJournal`；`scripts/workflow-canvas-output-c-browser.test.mjs` | 已完成 | 离开后能继续已保存工作 | 保留 |
| E01 | 整体 Workflow 执行 | 普通图可 `all`，旧落图按整图；托管 Output 走各卡执行，普通 all 明确拒绝选中托管节点 | `src/server-mode/WorkflowManagement.tsx` 的 `run`；`src/components/canvas/CanvasExecutionPanel.tsx` 的库启动；`server/src/modules/workflow-runtime/api.ts` 的 `prepare` | 部分完成 | 普通整图可用；托管合成图按 Output 操作 | D 延续逐 Output 意图 |
| E02 | 单节点及下游分支执行 | 普通 API 支持 single 与所选节点加上游依赖，独立画布有范围 UI。项目库普通 Run 默认 all，托管 Output 卡按单节点执行。D 是新分支；没有通用下游子图批跑 | `server/src/modules/workflow-runtime/api.ts` 的 `parseRequest`、`createCanvasOutputExecution`；`src/components/canvas/CanvasExecutionPanel.tsx:216,265` | 部分完成 | 用户可手动执行单个 Output，不能一键级联整条下游 | P2，保留当前模型 |
| E03 | 进度、节点状态与错误 | 普通 Run 显示聚合进度和节点状态/错误；托管卡有状态、取消、指令和错误反馈，沿用官方作业状态 | `src/components/canvas/CanvasExecutionPanel.tsx:298,340`；`src/components/canvas/CanvasManagedOutput.tsx`；`server/src/modules/workflow-runtime/api.ts` 的 `detail` | 已完成 | 可判断等待、运行、失败或有结果 | 保留既有反馈 |
| E04 | 失败节点画布定位 | Run 能识别失败节点和同版本对象；`locateCanvasNode` 可渲染快捷按钮，当前组合入口未传该回调 | `src/components/canvas/CanvasExecutionPanel.tsx:344`；`src/server-mode/ServerModeWorkspace.tsx:1320,1521` | 部分完成 | 需要按节点名自己寻找 | P1，按需接既有聚焦能力 |
| E05 | 重试、取消与恢复 | 相同命令和 key 可恢复提交，用户可发起新 Run；租约和 Slot 恢复、取消已落地。通用同 Run/Node Retry 对外明确关闭 | `server/src/modules/workflow-runtime/api.ts` 的 `capabilities`、`cancel`、`retry`；`server/src/modules/workflow-runtime/persistence.ts` 的 `recoverExpired`；`server/src/modules/workflow-runtime/state.ts` 的 `recoverWorkflowCheckpoint` | 部分完成 | 可安全重跑及恢复，未知派发需核查 | D 保留，不开自动重试 |
| E06 | Run 历史与结果关联 | Run 快照、Attempt、Slot、Definition 版本可追溯；旧无 Slot 内容和部分托管跨 Run 来源未在主详情展示 | `src/server-mode/WorkflowManagement.tsx` 的 `ManagedRun`、`RunThumbnails`；`src/server-mode/ServerModeWorkspace.tsx` 的 `WorkflowOutputRows`；`server/src/modules/workflow-runtime/outputs.ts` 的 `readCommittedInlineOutputs` | 部分完成 | 部分老 Run 看起来无结果，托管输入溯源不够直观 | P1，依据实际历史量决定 |
| A01 | AssetVersion 固定引用和来源 | 按项目和版本读取；快照固定值/素材摘要，引用保留素材，Promotion 按 Slot 写来源 | `server/src/modules/workflow-runtime/asset-image-source.ts` 的 `findAssetImage`；`server/src/modules/workflow-runtime/canvas-output-inputs.ts` 的 `freezeCanvasOutputInputs`、`frozenOutputImageLocation`；`server/src/modules/workflow-runtime/promotion.ts` 的 `commitPromotion` | 已完成 | 资产 head 更新不替换旧定版和历史结果 | 补 Linux 验收，继续复用 |
| A02 | Output 主动保存为 Asset | Text API/幂等与固定版本验证通过；Image 有提升服务和对话框。390px 素材预览关闭及返回这条浏览器路径未通过 | `src/components/canvas/CanvasManagedOutput.tsx:353`；`src/server-mode/ServerModeWorkspace.tsx:1167` 的素材对话框；`server/src/modules/workflow-runtime/promotion.ts` 的 `promoteOutput`；`scripts/w03-output-promotion.test.mjs:244` | 部分完成 | 窄屏返回链路存在时序不稳定迹象，已成功保存的资产可读 | P1，查关闭命中与焦点 |
| S01 | 现有媒体能力在目标环境可用 | 034 和媒体门禁存在。本轮 Linux 环境、图像派发/解码/提升、旧媒体投影未跑通验证 | `server/src/persistence/migrations/034_workflow_canvas_outputs.sql`；`server/src/modules/workflow-runtime/media-isolation.ts` 的 `assertMediaIsolation`；`scripts/workflow-canvas-output-b.test.mjs:535` | 证据不足 | Image/旧媒体是否可安全上线仍未证实 | P0 稳定性门槛 |

## 6. 按创作影响筛选

| 优先级 | 实际问题及已有能力 | 最小处理 | 数据合同 / 数据库 | 对 A/B/C 的影响 |
| --- | --- | --- | --- | --- |
| P0 · 复用可执行（M06、F04） | 放置、复制、版本绑定已有事务，但新托管节点缺实例，普通执行也拒绝接管。画布直接新增 Output 还存在先存图再登记的两个请求之间失败窗口。 | 复用现有放置与实例登记逻辑，在授权的事务内保证每个目标托管绑定有实例。直接新增可合并到已有写入事务，或在现有登记入口可靠重试并可见恢复。明确反馈是否已真正可执行。 | 沿用 Definition、Binding、实例/结果表和幂等回执；已有 034，D 无新增迁移。已存在的孤立绑定若有真实用户影响，先核对，再用同一写路径显式补登记。 | 保留已应用 revision 与原实例当前值、历史。失败时完整回滚或可恢复，防止双份绑定。 |
| P0 · 托管 Output 可安全编辑（N02） | 已有分辨率、普通类型选择和托管类型锁定。表单修改图片分辨率会切错 manifest，绑定校验拒绝。 | 表单按当前托管绑定与能力选取兼容 manifest；缺能力时在相关控件解释。锁定后限制类型操作，未锁用现有类型命令。服务端保持 034 校验。 | 不改变 manifest / DTO / SQL 结构；只修选择与现有写路径。 | 保持 Text/Image 规则、冻结 Run、旧 Slot 和兼容版本。 |
| P0 · 结果更新提示（C02） | 上游 Output 结果切换已有提示；固定文本改写已复现漏报。用户仍可主动重跑。 | 按冻结输入来源与本次实际消费的 Data 边比较。覆盖固定文本、AssetVersion、画布来源内容或素材，以及所消费边变更。区分选中的迭代指令与无关输入。 | 复用快照中的值、来源、边 ID、素材识别；不回填或重写快照，无迁移。 | 扩展 C 现有提示覆盖，保持 B 明确执行及结果不可变。移动、缩放、无关 revision 或资产 head 前移不误报。 |
| P0 · 稳定性门槛（S01） | 034 存在但未提交，旧 registry 能领取新版作业后失败。真实 Linux 媒体和旧落图未复验。 | 在同版本隔离环境跑既有 B/C 及媒体用例，核验 034、Worker、S3/媒体配额、项目 feature flag。把复现项和兼容用例变成 D 的验收门槛。 | 使用现有 034；D 方案不加新表、不迁移历史。 | 优先保障 B/C 可发布性。对未知外部结果保持现有暂停和人工核查策略。 |
| P1 · 窄屏从资产返回（A02） | 文本资产成功保存且内容可取。原始 W03 两次在 390px 的关闭步骤超时，诊断加入命中采样后实际鼠标关闭及返画布通过。 | 用同一 Dialog/素材预览路径检查稳定命中、焦点与重现条件。若产品 UI 可复现，局部修复。若仅夹具不稳定，收紧现有断言与交互等待。 | 只涉及现有 UI/浏览器回归，无迁移。 | 不改变 Promotion、AssetVersion 或画布历史。 |
| P1 · 失败定位与来源可读性（E04、E06） | 有失败节点、错误、版本筛选与画布聚焦能力，定位回调尚未接入。新旧 Run 的底层来源有记录，展示范围有限。 | 优先复用聚焦回调与同 revision 判断。若受影响旧 Run 确实存在，复用已有受权节点读取展示旧内容；冻结来源按已有 DTO 的可用字段显示。 | 定位无需合同或数据库变动。若现有 DTO 未暴露冻结来源，本批只做已有数据可呈现的范围。 | 不改变 Run/Slot 或项目权限。排在 P0 之后。 |
| P1 · 复制范围（M05） | 同项目普通副本存在。有图、旧写回和非便携参数受限制。 | 先明确当前复制可用条件。产品若确认同项目图片副本需要保留固定版本，再通过现有授权和复制路径处理，不能产生失效引用。 | 可沿用 assetId/versionId，现阶段不引入新的复制 Schema 或迁移。 | 保留项目隔离、固定引用与写回保护。 |
| P2 · 工作流元数据和表单视觉能力（M02、F02、F03） | 名称、双栏、即时会话草稿和可视化互换已经够用。描述、持久草稿与持久布局暂缺。 | 暂缓。若有实际使用需求，先定义草稿恢复/放弃与排序语义，再讨论可选字段或本地状态。 | 本期无数据变化；未来持久化需单独评估旧数据和兼容，无迁移结论。 | 保持现有编辑与 DAG 执行时序。 |
| P2 · 通用调度/产品扩展（E01、E02、E05） | 有普通整图、单节点与带上游依赖执行、手动 B/D 与重跑。通用下游级联和安全同 Run Retry 还未实现。 | 暂缓。现阶段保留逐 Output、幂等恢复与明确新 Run。通用节点框架、新类型、Video/Audio、跨 Workflow 引用、社区和商业化均在范围外。 | 本期无数据变化。未来需另评审执行合同。 | 避免重复阶段 B/C 或启动阶段 E。 |

## 7. 阶段 D 最小实施方案与验收

### D1 · 让已保存流程能安全复用和编辑

复用 `WorkflowDefinitionEditor`、现有画布放置事务、`CanvasOutputAuthoring`、`CanvasOutputRepository` 和版本校验。优先修托管实例初始化和表单 manifest 一致性。并行核验部署所需 Worker/034/媒体能力，先满足相应链路的稳定性门槛。

- 用项目 Workflow 管理中心或画布编辑器创建、编辑、保存普通 V2，刷新能重开。原画布显式保存只影响当前绑定，项目管理中心保存新 revision 后原画布与旧 Run 仍可读。
- 对含托管 Text Output 的流程验证目录配置副本后放置、同画布再次放置、移出后重放。已有第二画布时也能在同项目放置。目标各有独立实例，可首次成功生成。源实例当前值、历史、Asset 与 Slot ID 不变。对相同放置命令重试不重复登记，跨项目及过期 revision 仍失败。
- 验证表单复制托管节点与画布直接新增的登记边界。模拟放置或登记失败及响应丢失，结果须整体回滚，或有明确、重试后能执行的恢复路径。保留普通节点配置复制和既有连线语义。
- 能力支持时修改托管 Image 分辨率，保存仍用托管 manifest，重开保留。首次成功后类型保持锁定，失败/取消时仍遵从阶段 B。无能力时控件给出准确状态。
- 在空库与既有旧数据 fixture 验证 034，普通 Text、固定版本、取消、未知派发与成功 Slot 后恢复持续通过。对声明支持 Image 的目标 Linux Worker，三条 B 媒体用例实际运行，补一次 Image Output 提升资产回读；不得只凭 Mac 跳过判定通过。完成同版本 Worker 编排证据后再开启新版命令。

### D2 · 让下游更新提示可信

沿 `CanvasOutputAuthoring.describe`、`frozenOutputSourcesUpdated` 与现有卡片提示处理。保留手动重新执行；W03 窄屏路径作为相邻回归，只有诊断定位后才纳入局部修复。其他 P1 独立排期。

- 上游定版 Output、固定文本、固定图片版本、画布内容来源或实际消费连线改变后显示既有更新提示。仅移动、缩放、无关配置变动、资产 head 前移时不出现提示。对迭代场景按实际所选指令判定。
- 提示出现时，当前旧结果、原 Run 的冻结输入和历史保留。刷新后提示一致。只在用户主动执行后采用新输入；成功后清除提示，失败保留原成果。回归 B 原位、D 分支和下游选择旧版本。
- 在桌面与 390px 核对关闭预览及返回画布，关闭/取消/保存动作的键盘焦点和错误反馈可用。原始 W03 回归应有稳定结果，根因仍不明时保留为已知问题。无需调整整体布局、主题或控件系统。

## 8. 数据与架构影响

- 去重与一致性复用采用现有唯一键、幂等回执、Canvas/Definition revision。034 的活动实例唯一键包含 `project_id, canvas_id`，可表示同项目不同画布的独立实例。源历史继续引用原 Run 和成功 Slot。D1 只生成必要的目标实例与绑定，D2 只读快照并更新状态判断。见 [034](../../../server/src/persistence/migrations/034_workflow_canvas_outputs.sql)、[实例仓储](../../../server/src/modules/workflow-runtime/canvas-output-repository.ts)。
- 三种现存语义分别处理。`output.canvas@1` 是历史写回节点及回执。可选 `workflowOutputs` 是 V2 已有端口的输出声明。后缀为 `-canvas-output-v1` 的生成节点和 034 实例承载画布连续创作。普通 Workflow Run、旧写回和新托管结果继续使用原入口，输出数据保持不可变。见 [工作流图合同](../../../src/infrastructure/repository/workflow-graph.ts)、[迁移提案](workflow-port-output-migration.md)、[执行 API](../../../server/src/modules/workflow-runtime/api.ts)。
- 本方案无新的数据库迁移、对外 API、Schema、DAG 结构或供应商依赖。UI 使用已存在的服务层，Worker 继续通过 Provider Adapter 执行。已有 localStorage、项目数据、旧 Definition 与历史 Run 保留。必要的测试补充聚焦已复现的边界。

## 9. 分支、未提交文件与兼容风险

| 核查点 | 当前证据与稳定性要求 |
| --- | --- |
| 当前分支对比 | HEAD `6975196`（`codex/workflow-detail-and-resolution`）比本地 `main` `61aa4f1` 多一提交，无本地 main 独有提交。与缓存 `origin/main` `877218c` 历史各独有一提交，但两者已提交文件树均为 `1de872de`。未刷新远程引用。 |
| B/C 未提交完整性 | 审查开始时 84 个跟踪文件修改，90 个实际未跟踪文件（折叠显示 39 项），0 暂存。跟踪 diff 约 3552 增、931 删，`git diff --check` 通过。034、`canvas-output-{authoring,inputs,repository}.ts`、托管 UI/服务、Input/几何及 B/C 测试都在未跟踪文件内。仅查看 HEAD 或复制 tracked diff 会漏掉整段能力。另有游戏引擎和技能训练等改动，记录范围时按文件区分。 |
| 034 应用与回退 | `migratePostgres` 读取按序迁移，执行事务和 checksum；正常 Server 启动不自动运行迁移。034 增加两个表及实例约束/不可变触发器，还对 `canvas_objects` 增加生命周期保护，无旧数据回填。目标环境若未来升级，先隔离验空库与旧数据升级，使用现有迁移入口。审查期间只对隔离库跑了迁移。未来出现故障优先暂停新版命令并保留已写数据，通过兼容版本恢复，避免删除结果表。见 [迁移执行](../../../server/src/persistence/postgres.ts)、[034](../../../server/src/persistence/migrations/034_workflow_canvas_outputs.sql)。 |
| Worker 版本 | `WorkflowPersistence.claim` 无 Worker 版本筛选，`NodeExecutorRegistry.resolve` 精确匹配 schema、registry、executor 及 adapter。B fixture 证实旧 registry 领取新版作业会进入失败、零模型派发。Server 配置可在同进程启动 Scheduler，`--api-only` 只控制静态交付。未来上线应先清点并完成旧消费者收尾、确认同版本 API/Worker/客户端与队列，再开放托管命令。见 [作业仓储](../../../server/src/modules/workflow-runtime/persistence.ts)、[执行器查找](../../../server/src/modules/workflow-runtime/executor.ts)、[Server 装配](../../../server/src/index.ts)、[B 兼容测试](../../../scripts/workflow-canvas-output-b.test.mjs)。 |
| 媒体、Node 与运行环境 | 按项目开启 Text/Image capability，核查对应模型、派发限制、私有 S3 与三个 `FORGE_OUTPUT_*_BYTES` 配额。需要解码的媒体路径要求可写委派的 Linux cgroup v2 memory/pids 子树和绝对 `FORGE_OUTPUT_CGROUP_ROOT`。Text 使用图片参考也有媒体门禁；Image Promotion 按现有部署配置验证其独立验证 Worker socket。README 的 Node 要求为 22.13+ 的 22.x 或 24+。本轮 Mac 未用真实 Provider 或生产配置。见 [环境变量示例](../../../.env.example)、[媒体隔离](../../../server/src/modules/workflow-runtime/media-isolation.ts)、[Promotion 验证](../../../server/src/modules/workflow-runtime/promotion-worker.ts)、[README](../../../README.md)。 |
| 旧 Workflow、旧 Run | V1 可解析和预览，manifest 映射不明确时保留未解析节点，现有画布放置入口要求 V2。旧固定版写回继续读原 Canvas 位置、目标和回执。无 Slot 的旧 Attempt 仍可通过受权 nodes 接口读取，主结果区只展示 Slot 会漏显。归档停止新 Run，历史和已有画布对象保留。兼容验收保留现有数据，不自动迁为托管实例或伪造 Slot。见 [读取合同](../../../src/infrastructure/repository/workflow-graph.ts)、[旧结果读取](../../../server/src/modules/workflow-runtime/outputs.ts)、[D1 兼容测试](../../../scripts/p09-d1-reader-compatibility.test.mjs)。 |
| 表单与运行一致性 | 权威图是固定版本 V2 与 registry manifest，不把前端预览状态当执行合同。需修的具体边界是托管签名/类型锁与新绑定实例生命周期。继续用 existing revision guard 处理并发和不兼容端口。 |

## 10. 需要产品确认

1. **复用初始化。** 建议新放置/复制的托管 Output 继承可执行配置与初始类型，初始无结果、未锁定。历史归属原实例，移出后重放同样建立新实例。确认是否符合“复用”的预期。
2. **图片配置的副本范围。** 同项目复制是否保留已授权的固定 `assetId/versionId`，包括当前处于 Text 的备用图。旧写回目标、外部画布对象依赖继续沿用现有保护。
3. **编辑与版本语义。** 建议保留显式保存、已应用版本固定、当前显式升级范围和归档停止新 Run 行为。确认是否有实际需求让节点草稿跨刷新、视觉排序持久化，或允许拓扑原位升级。这些不影响本次 P0 修复。
4. **发布验收范围。** Image 纳入本次基础闭环上线时，真实 Linux 媒体验收是门槛。若先验收 Text，确认图片配置能力与实际生成能力在目标环境的公开范围。确认是否有用户依赖无 Slot 旧 Run，以决定历史详情补显优先级。

## 11. 审查结论

- **是否具备完整基础创作闭环？** 单画布 Text 创作已闭环。项目级复用仍会产生无法执行的托管 Output，真实 Image 链路还缺本轮目标环境验证，因此完整基础闭环尚未验收。
- **最影响使用体验的三个问题？** 已启用 Output 的流程复用后无法生成，现有表单修改托管 Image 分辨率可被拒绝，以及修改固定上游输入后当前结果没有更新提示。
- **哪些问题无需开发？** 已有表单、版本化 Definition、项目列表与详情、普通流程放置、固定绑定、四向连线、Text/Image 输入保留、B/D、结果历史与选择、正式 Scheduler 和资产提升已有实现。真实媒体与部分旧兼容场景优先补验。
- **阶段 D 最少做什么？** 两批补齐放置实例、托管编辑一致性和已消费输入提示，做现有回归。W03 优先诊断，只处理已证实的局部问题。
- **是否有比加功能更优先的稳定性问题？** 有。先验证未提交依赖、034、Worker 同版本、媒体环境、旧 Definition 和 Run，确保已有创作链可以安全运行。

本轮仅在当前工作区新增本报告，未提交 Git、合并或部署。报告待产品确认，尚未进入实施。
