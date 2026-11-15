# Phase 09 G03 非生产全局架构审查｜2026-11-13

G03 已启动并完成本轮静态审查，状态为 **Review Complete / Pending Product Confirmation**。发现一处已证实的项目授权边界缺口，以及会影响后续集成的 Workflow 展示和 Text Promotion 恢复问题。按现有业务契约修复这些接缝即可继续推进，无需重构领域模块。

审查对象为当前工作区集成候选，包括未提交及未跟踪的实现。Git HEAD `f58e61f` 只标识 P08.5 基线。方法为从应用入口、授权和状态读取追踪至持久化，再核对既有验收。依据为 [Phase 09 README](README.md)、[实施计划](implementation-plan.md)、[验收矩阵](acceptance-matrix.md)、[风险与决策](risks-and-decisions.md)和[治理收敛](governance-convergence.md)。

## 模块依赖与数据所有权

| 模块 | 现有入口与依赖 | 事实来源及边界 |
| --- | --- | --- |
| Project | Local ProjectProvider → Service Access。Server API → Session / Membership → 项目仓储。 | 项目及上下文由对应模式的仓储持有。Server 角色及资源归属由服务端判定。 [App.tsx](../../../src/App.tsx#L104) · [policy.ts](../../../server/src/modules/authorization/policy.ts#L16) |
| Canvas | Local Canvas Controller → Facades / Canvas Service。Server Canvas、绑定和执行 Port → 项目 API。 | Canvas 管布局、对象与固定引用。连接和运行面板消费 Workflow 定义与运行投影。轮询、浏览器选中项和未决启动命令属于 UI 协调状态。 [useCanvasController.ts](../../../src/app/providers/useCanvasController.ts#L203) · [execution-port.ts](../../../src/app/service-access/execution-port.ts#L10) · [canvas-execution.ts](../../../src/services/workflow/canvas-execution.ts#L35) |
| Workflow | Server API → 固定 revision、输入及上下文快照 → Job → Scheduler / Node Executor → Attempt / Output。 | API 按项目读写。Job 管调度和租约，Execution/NodeRun 管领域状态，Attempt/Batch/Slot 管已提交输出。Local v2 执行仍受门禁，Fake 执行器来自测试装配。 [api.ts](../../../server/src/modules/workflow-runtime/api.ts#L72) · [scheduler.ts](../../../server/src/modules/workflow-runtime/scheduler.ts#L90) · [state.ts](../../../server/src/modules/workflow-runtime/state.ts#L127) |
| Asset | 手工创建和 Agent 资产工具进入 Asset Service。Workflow 已提交 Output 经显式 Promotion 创建首个 AssetVersion。 | Run/Attempt 是生成历史。AssetVersion 固定素材和来源，Receipt 记录提交结果。图片复用已提交对象，Text 创建文本 Material。 [tool-registry.ts](../../../server/src/modules/agent-runtime/tool-registry.ts#L85) · [promotion.ts](../../../server/src/modules/workflow-runtime/promotion.ts#L122) |
| Agent | Local 正式任务经 Service Access，实验模型工具走旧 Gateway。Server Task/Run 经 Runner、Provider Adapter 和受限 Tool Registry。 | 正式 Server 模型调用产生 Invocation，并经工具保存 Material、AssetVersion 和引用。旧 Gateway 的内存 usage、实验输出和正式 Invocation 分属两条调用链。 [AgentWorkspace.tsx](../../../src/agent/AgentWorkspace.tsx#L54) · [runner.ts](../../../server/src/modules/agent-runtime/runner.ts#L84) · [tool-registry.ts](../../../server/src/modules/agent-runtime/tool-registry.ts#L85) |
| Review | Local Review Service / Repository。Server 查询经授权，创建与决策返回能力未开放。 | Local 资产审核与 Workflow 运行中的审批各自维护状态。Server 事后审核仍为延期范围。 [review-service.ts](../../../src/services/review/review-service.ts) · [business-router.ts](../../../server/src/api/business-router.ts#L386) |
| Export | Local Export Service 读取版本、Material 和 Review。Server E1-A 从固定 Text AssetVersion 生成并下载 UTF-8。 | 版本快照和文件摘要支持稳定交付。Server 下载复核 Export、Asset 权限和实际文件摘要。 [export-service.ts](../../../src/services/export/export-service.ts#L24) · [business-router.ts](../../../server/src/api/business-router.ts#L390) |

Local IndexedDB 与 Server PostgreSQL / 私有对象存储分别持有各模式的数据。入口按模式切换，本轮抽查链路未发现跨模式双写。Server 的 Execution 与 TaskRun 状态由同一事务内更新，队列状态与领域状态服务于不同消费者。仍有一处 Local 首页资产的并行旧数据源及一处读取绕过 Repository，见下表。 [main.tsx](../../../src/main.tsx#L12) · [runtime.ts](../../../src/app/bootstrap/runtime.ts#L9) · [state.ts](../../../server/src/modules/workflow-runtime/state.ts#L19)

## P0–P3 清单与最小修复

| 编号 / 优先级 / 定性 | 代码证据与实际影响 | 最小修复与定向验收 |
| --- | --- | --- |
| G03-01 · **P0** · 已证实，旧 AI HTTP 路由缺项目授权 | 正式 Server 的 `/api/v1` handler 跳过 `/api/ai/*`，外层直接交给旧 Gateway，分发早于 `apiOnly` 检查。Gateway 的 Origin 检查与 body 形状校验未验证 Session、Membership 或实际 Project 归属。配置服务端密钥时，这条代码路径可调用付费模型。usage 路由直接返回进程内全局用量记录。影响取决于入口可达性和配置，部署代理范围未核验。既有 Gateway 测试以 stub Provider 证明无需项目会话即可进入模型调用和计量链路。 [router.ts](../../../server/src/api/router.ts#L112) · [index.ts](../../../server/src/index.ts#L74) · [tokenbox-gateway.mjs](../../../server/tokenbox-gateway.mjs#L59) · [Gateway 测试](../../../scripts/tokenbox-gateway.test.mjs#L48) | 在 Server 入口默认关闭旧实验路由。若产品保留可信本地入口，将启用限定在明确的开发装配。正式模型请求复用已有身份和项目权限，计量按权限返回。用无真实密钥的定向路由测试验证未授权请求不会进入 Adapter、API-only 行为及项目用量隔离。 |
| G03-02 · **P1** · 已证实，Promotion 输出列表缺页且掩盖读取失败 | Server 返回默认 20 条 attempt 摘要和 `nextCursor`。工作台只读取首屏，再过滤可资产化类型。符合条件的 Slot 位于后续页时无法选择。读取异常与合法空结果共用空文案。Text 确认也只扫描首屏。 [business-router.ts](../../../server/src/api/business-router.ts#L116) · [ServerModeWorkspace.tsx](../../../src/server-mode/ServerModeWorkspace.tsx#L78) · [确认路径](../../../src/server-mode/ServerModeWorkspace.tsx#L190) | 消费现有 cursor，增加加载更多及独立读取错误和重试状态。覆盖首屏无匹配而第二页有输出、读取失败、切换项目后的旧响应。 |
| G03-03 · **P1** · 已证实，常规 Text UI 未使用收据恢复路径 | 普通 Text 提交使用通用 mutate。API client 对同页、同请求内容的可重试错误暂存原键，但缓存只在内存中。提交响应丢失后若整页重载，普通工作台既无法查到 Text 收据，也无法恢复原键。此时重新提交会使用新键。Text Receipt 按命令键去重，服务器允许不同键创建新的正式资产。现有恢复测试证明原键可找回版本。集成开关下的 Text 确认读取仅用于非生产环境。 [工作台提交分支](../../../src/server-mode/ServerModeWorkspace.tsx#L202) · [API client](../../../src/api/client.ts#L90) · [promotion.ts](../../../server/src/modules/workflow-runtime/promotion.ts#L122) · [A 真实补证](c02-04a-l2-acceptance.md#四项补证) | 在调用方为一次 Text 操作保存原始 payload 和稳定键，未决时用同键恢复。显式新建继续使用新键。保持服务端 Text 业务语义和现有回滚机制。覆盖响应丢失、重载、恢复和有意再次创建。 |
| G03-04 · **P2** · 已证实，Canvas 可拼接两个读取时点 | 详情端点已从 Execution payload 生成节点状态。Canvas 读详情后又请求分页 nodes，替换原节点。Worker 在两次读取之间提交时，一次渲染可能组合旧 Run 和新节点状态，已提交数据不受此展示路径影响。现有测试证明正常轮询和取消，未提供跨请求修订号一致性的证据。 [api.ts](../../../server/src/modules/workflow-runtime/api.ts#L108) · [canvas-execution.ts](../../../src/services/workflow/canvas-execution.ts#L67) · [控制器测试](../../../scripts/p09-c02-03-controller.test.mjs#L45) | 将详情已有节点投影作为 Canvas 本次 Run 和节点状态来源。若面板必须展示分页输出详情，按 revision 刷新一致的快照。定向覆盖轮询间发生状态提交的情况。 |
| G03-05 · **P2** · 已证实，Local 首页资产与正式资产库读取不同来源 | Dashboard 卡片读取旧 `forge-demo-data-v1`，正式资产页使用 AssetWorkspace。通过正式 Service 创建的资产不会自动进入旧首页列表。App 还保留一个直接写旧资产状态的对话框分支，搜索未找到打开该分支的调用点，按不可达残留登记。 [App.tsx](../../../src/App.tsx#L67) · [首页及资产入口](../../../src/App.tsx#L151) · [旧存储](../../../src/assets/legacy-ui-store.ts#L1) | Dashboard 的当前项目资产改读正式 Asset 查询，Community 演示数据独立保留。验证已有正式记录及空项目，再清理确认不可达的旧写分支。保留原存储键与原始数据。 |
| G03-06 · **P2** · 已证实，Local Export 直接依赖 Review 表结构 | Export 直接读取 IndexedDB `review_records` 及 envelope 字段，其他 Asset/Material 数据已走接口。这是读取层的维护耦合，未发现业务写入绕过或现有审核快照错误。 [export-service.ts](../../../src/services/export/export-service.ts#L30) | 在修改 Export/Review 时把现有按项目读取移入 Review Repository，并保留历史快照形状。用原文件和批量导出专项验证。 |
| G03-07 · **P1（D2 前置）** · 已证实，正式 Workflow 尚无已装配的模型 Executor | 默认节点 manifest 不可执行，preflight 检查 manifest 可用性，Scheduler 的默认 Executor Registry 为空。Agent Runner 则将 provider、返回类型、Invocation provider 和运行模式绑定 TokenBox。模型传输可复用，任务编排和输出提交仍有不同职责。 [workflow-node-registry.ts](../../../src/infrastructure/repository/workflow-node-registry.ts#L48) · [api.ts](../../../server/src/modules/workflow-runtime/api.ts#L84) · [scheduler.ts](../../../server/src/modules/workflow-runtime/scheduler.ts#L27) · [runner.ts](../../../server/src/modules/agent-runtime/runner.ts#L84) | 到获批 D2 切片时，从现有服务端 Adapter 提取 Agent 和首个 Executor 实际共享的最小调用接口。由组合入口注入，以服务端结果写真实 provider/model/usage/request ID。用一个获批节点贯通 typed output、Promotion 与版本来源。避免提前引入供应商平台或第二套 Worker。 |
| G03-08 · **P3** · 可选优化 | Server Workflow 列表在既有 Mac＋Vultr 配置有高延迟，报告记录过 15 秒以上的 GET。当前证据未拆分网络、序列化与 SQL 各段成本。 [真实集成计时](d1-evidence/c02-04b-runtime/final-integration-2026-11-13/README.md) | 如后续仍影响使用，先测分段耗时和请求数量，再决定是否调整查询。 |

## AI 接入与资产交接

浏览器的 TokenBox Adapter 请求 Forge 自己的 HTTP Gateway，密钥和上游传输在服务端。Gateway 与 Server Agent Adapter 共用配置和 usage 解析，但分别实现上游请求与错误处理。浏览器 registry 与 Agent 运行模式目前只表达 TokenBox。新增供应商需要服务端组合和调用类型调整，不能靠增加前端模型名完成。对新增真实 Workflow 节点，复用服务端传输和标准调用结果即可，权限、任务状态、Invocation/计费记录及幂等分别由当前编排边界处理。 [客户端 Adapter](../../../src/ai/tokenbox-adapter.ts#L18) · [浏览器 registry](../../../src/ai/registry.ts#L2) · [服务端 Adapter](../../../server/src/modules/agent-runtime/tokenbox-adapter.ts#L14)

Agent 的正式图片工具已有 TaskRun → Material → AssetVersion 路径。Workflow 使用 NodeRun/Attempt → 已发布 Slot → Promotion → AssetVersion，保留不同的来源类型。新增真实 Executor 应提交 typed output，后续显式资产化复用既有路径。旧实验工具的结果只进入实验界面，不能作为正式资产交付证据。 [tool-registry.ts](../../../server/src/modules/agent-runtime/tool-registry.ts#L85) · [promotion.ts](../../../server/src/modules/workflow-runtime/promotion.ts#L151) · [AgentWorkspace.tsx](../../../src/agent/AgentWorkspace.tsx#L54)

## 稳定边界、证据与未验证项

- 保持 Project 授权策略、Local/Server 隔离、DOM Canvas、固定 Workflow revision、Scheduler fencing 和 PostgreSQL 不可变输出约束。失败及取消时，未发布输出进入 retained，已发布输出保留。未知结果优先进入人工处理，Server Run Retry 当前受安全门禁拒绝。既有 C02-03 和 D1 证据支持声明范围。 [state.ts](../../../server/src/modules/workflow-runtime/state.ts#L29) · [api.ts](../../../server/src/modules/workflow-runtime/api.ts#L125) · [021 迁移](../../../server/src/persistence/migrations/021_workflow_output_persistence.sql#L124) · [C02-03 验收](c02-03-canvas-workflow-execution.md) · [D1 非媒体证据](d1-nonmedia-convergence.md)
- 保持 Promotion 的服务端事务和授权复验、图片按 Output 去重、Text 同键去重，以及 E1-A 固定版本交付。真实证据覆盖图片和 Text 的创建、持久化及原键重放。图片 Worker 在事务外核验对象及解码，提交时重新读取来源。正式工作台恢复问题属于 G03-03。 [Promotion 实现](../../../server/src/modules/workflow-runtime/promotion.ts#L30) · [Mac＋Vultr](d1-evidence/c02-04b-runtime/b1-mac-vultr-acceptance.md) · [A 验收](c02-04a-l2-acceptance.md) · [E1-A 矩阵](acceptance-matrix.md#e1-a-实施后专项验收2026-11-13)
- D1 已有 JSON/Text/Boolean 提交、受控读取及已知结果恢复证据。部署切换和回滚、完整媒体生产恢复、引用根逐类竞争仍有证据缺口。现有 C02-04 验收只覆盖记录中的 Promotion/Canvas 引用切片，不据此判定全部生命周期场景已通过。 [D1 缺口表](d1-nonmedia-convergence.md#dp-0108-收敛后状态) · [状态总表](acceptance-status-2026-11-13.md)
- 文档差异：Phase 09 README 的早期结论仍写着 Server Workflow Execution API 未开放、Canvas 无持久化连接、Export 无下载。当前代码已具备受控执行命令和测试 Fake 路径、连接读写与固定版本投影、E1-A Text 下载。早期结论作为历史快照保留。 [README.md](README.md) · [business-router.ts](../../../server/src/api/business-router.ts#L384) · [C02-02 验收](c02-02-canvas-visual-connections.md)
- C02-04B Development Acceptance 继续 **Accepted / Closed**。Production Release Gate **Blocked**，P0-02 **Open**。Worker Crash **Pass**，decoder OOM Isolation **Partially Verified**，端到端恢复 **Not Verified**。G03 发现和 P0-02 分别跟踪。 [状态总表](acceptance-status-2026-11-13.md)

## 后续任务顺序

1. **先处理 G03-01。** 确认旧实验入口在当前交付中的用途，按最小边界收口正式 Server 路由。用 stub Provider 验证权限和拒绝路径。
2. **合并安排 G03-02 和 G03-03。** 沿用输出查询与 POST 契约，优先恢复后续页可达性和 Text 未决命令。用少量 API 与 Chrome 场景补证。
3. **按需处理 G03-04 至 G03-06。** Canvas 状态一致性可独立修复。首页和 Review 读取收口随相应页面改动推进。涉及 UI 的实施按项目规则应用 impeccable。
4. **按依赖推进 C03 和 D2。** C03 继续核对适用 D1/GD-02 和 E1 范围后进行 Fake 工程闭环。D2 待前置和范围批准后处理 G03-07。G03-08 在有性能数据时再定优先级。D1 独立收口自身未验收项目，生产 P0-02 仍在发布准备阶段处理。

本轮交付为代码静态审查和修复计划。既有测试按原环境与范围引用，未重跑功能测试、付费模型或故障注入。G03 审查等待产品确认，实施任务待独立安排。
