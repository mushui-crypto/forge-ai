# P09-C02-03｜Canvas Workflow Execution 实施与验收报告

日期：2026-11-12。阶段状态：**Approved / In Progress，等待产品验收确认**。本报告只申请本阶段 Fake 工程执行接入验收，不自行宣布 Approved / Closed，不启动 D1。

## 交付范围与能力声明

完成 Canvas → 现有 Server Workflow Run → 独立 Worker → PostgreSQL → Canvas 状态反馈闭环。运行输入图来自固定 revision 的 Workflow Definition v2；画布对象仅用于 Binding 校验与状态投影，未建立第二套 DAG、Run 存储或调度器。

Local 保留 Definition v2 编辑和既有历史，仅明确显示不支持执行，不降级为 v1、不调用 Server 代跑。Server 生产装配仍使用现有关闭的 Registry，没有启用的真实 Workflow Executor；预检会拒绝不可执行节点。隔离测试显式注入既有 Fake Executor，UI 显示 **Simulation / Fake Execution**，输出仅正式成功 Attempt 的安全 JSON，不是可交付资产。没有付费模型、媒体持久化或 AssetVersion Commit。

## 治理同步与历史需求

已读取 Notion 指定路线图最后编辑时间 2026-11-12T10:59:16.111Z 的批准节；以其最新治理决定覆盖此前历史草案。D1 为 C02-04 前置能力包，不创建正式 P09-D1/D2/E1；GD-02 具体时序尚未批准，留待 D1/C02-04 设计门禁。当前链为 C02-03 → D1 → C02-04 → E1 → C03 Fake 工程验收 → D2 → 独立真实 AI 生产验收，无反向依赖。

C03 验收 Fake 业务闭环；P09-F 为 Production Readiness & Operational Assurance，退出细则待定。8 个当前 C 编号唯一，5 个旧范围保持 Superseded，已关闭阶段与测试历史保留。旧 C04 的运行摘要本阶段覆盖，输出持久化归 D1，资产版本/画布结果引用归 C02-04；旧 C05 的图源与固定版本边界沿用，Studio v2 编辑、实时通知、跨页刷新和草稿协调未覆盖部分继续 Backlog。完整当前表与历史映射见 [实施计划](implementation-plan.md)、[治理记录](governance-convergence.md)。

Notion 治理方向与本地一致；本轮开发证据及待验收状态尚由产品确认、ChatGPT 维护到远端，未写入 Notion，也未把本地实现声称为远端阶段关闭。

## 文件与职责

相对于本轮开始时既有未提交状态，只在下列范围追加修改；此前用户修改保留。

| 文件（仓库根目录相对路径） | 实际变化 |
| --- | --- |
| `src/services/workflow/canvas-execution.ts` | 新增命令/查询控制器、绑定分组、预检匹配、持久命令键、刷新/历史、轮询退避及账号作用域隔离 |
| `src/app/service-access/execution-port.ts` | 新增现有 apiClient 的窄 Port；历史与 NodeRun 分页读取 |
| `src/components/canvas/CanvasExecutionPanel.tsx`、`canvas-execution.css` | 新增折叠执行区、scope/Revision/预检/启动、状态/进度/节点详情/历史、取消及安全重试门禁；Local 提示 |
| `src/server-mode/ServerConnectionCanvas.tsx` | 在既有 Canvas 加执行区，按 Definition + Revision + Node Binding 映射正式运行状态 |
| `src/server-mode/ServerModeWorkspace.tsx` | 传递 actor/authEpoch，防账号切换迟到响应 |
| `src/components/canvas/CanvasWorkspace.tsx` | Local v2 显式执行门禁，原编辑交互保留 |
| `server/src/modules/workflow-runtime/canvas-binding.ts` | 新增画布 Revision/绑定校验，创建事务内再次校验并锁定画布文档 |
| `server/src/modules/workflow-runtime/api.ts` | 复用创建准备流程作只读预检；增加能力与 canCancel 投影，沿用授权/输入校验/执行快照 |
| `server/src/modules/workflow-runtime/persistence.ts` | 在原创建事务内追加 Binding guard；同键已有 Run 优先返回，沿用身份与收据 |
| `server/src/api/business-router.ts` | 追加能力、Canvas 预检/启动路由；委托原 Runtime 创建，不另建引擎 |
| `scripts/lib/p09-b05-r1-process.mjs` | 测试装配的 Simulation 标记及仅 localhost 的测试浏览器 origin；生产装配不启用 Fake |
| `scripts/lib/p09-c02-03-fixture.mjs` | 独立可销毁测试数据库、真实 API/Worker 子进程与合成 fixture |
| `scripts/p09-c02-03-controller.test.mjs`、`p09-c02-03-server.test.mjs` | 控制器 12 项、Server 集成 16 次测试执行（含父测试） |
| `scripts/p09-c02-03-browser.mjs`、`p09-c02-03-regression.mjs` | 真实 Chrome 23 项、两轮回归与同代码指纹断点续跑 |
| `package.json` | 新增专项/Chrome/全回归命令；PG 套件纳入新增 Server 测试，无新增依赖 |
| 7 份规划治理文档、本报告及 `c02-03-evidence/` | 当前决策、实际接口与验收证据；历史报告/ADR/Graph Contract 不变 |

## 实际接口与执行流程

| 方法 / 路径（统一前缀 `/api/v1/projects/:projectId`） | 行为 |
| --- | --- |
| GET `/workflows/execution-capabilities` | 项目内角色执行许可、运行模式、Run Retry/Node Retry 不可用投影；节点实际能力由预检验证 |
| POST `/canvases/:canvasId/workflow-executions/preflight` | 只读检查固定图、scope、输入/节点能力、绑定和 expectedCanvasRevision；返回选中节点 ID、固定 revision 与 mode |
| POST `/canvases/:canvasId/workflow-executions` | 原创建请求加 expectedCanvasRevision；要求同一命令键，复用现有 Runtime 原子创建与快照 |
| GET `/workflows/executions?definitionId=…`、`/:id`、`/:id/nodes` | 复用历史/detail/分页节点查询，读取正式持久状态；详情追加 canCancel/mode 与安全重试标志 |
| POST `/workflows/executions/:id/cancel` | 复用原取消与 expectedRevision；取消确认响应不是 Worker 停止证明 |
| POST `/workflows/executions/:id/retry` | 沿用既有安全拒绝；无 Node Retry 路由，不复活旧 Run |

前端在已绑定 Workflow 组中选择固定 revision，选择 all / single / dependencies，先检查执行条件，显示 Server 返回的实际节点范围，再确认启动。当前 UI 不提供外部资产输入配置或模型 overrides；依赖必填外部输入的 Definition 由预检明确拒绝，不填入假输入。Dependency 只排序；Data 排序并传值；Reference 不形成依赖、不扩展 scope。未绑定普通对象不变成节点；同 Definition 未显示在画布的执行节点仍可在 Run 列表看到。

创建事务在 session/项目授权与幂等收据的既有保护下，再次校验画布 Revision、绑定节点存在、组内固定版本和唯一性；Canvas 文档共享锁与原受控写入互斥，防预检到提交的绑定变化。新 Definition revision 不自动升级 Binding，旧绑定可以继续运行其固定版本。Run 快照保留，后续编辑或另一 Canvas 升级不重写历史。

## 状态、恢复与安全边界

只投影权威 pending/running/succeeded/failed/cancelled/paused 与 NodeRun；上游失败导致下游 cancelled，安全原因 dependency_failed；等待 Worker、取消待确认和 outcome_unknown 分别提示。进度是已结束节点数/正式 NodeRun 总数，不伪造执行成功。历史 Run 与当前 Binding revision 不同则显示差异，不把状态覆盖到当前画布节点。

轮询默认 1.5 秒，错误指数退避封顶 30 秒；同控制器单一读取、AbortController/epoch 清理、跨账号/项目/Canvas 作用域隔离。Run/NodeRun/输出不另存前端；仅存选择 ID、未确认启动的原命令键和请求，先成功持久化恢复信息再写 Server，存储不可用时禁用启动。刷新只查询，不自动创建；用户显式恢复命令时复用原键及载荷，响应丢失不生成第二 Run。历史分页加载后继续轮询不会丢已加载页。历史查询按项目与 Definition 过滤，可查看该 Workflow 在项目内的运行；不是新增 Canvas 私有运行系统，当前选择 ID 则按账号/项目/Canvas 保存。

取消按既有权限与 revision，409 时重新读取并提示，用户可用最新状态再取消；不放宽并发控制。取消复用原状态幂等语义（运行中持久取消标记及单次事件、已取消返回终态），没有新增独立逐键取消收据。Run Retry 与 Node Retry 分开显示为禁用：现有 Runtime 无可靠终态 lineage/副作用收据保障，不能把新建 Run 或未知结果重放冒充重试。Worker SIGKILL 后保留 outcome_unknown/paused，不自动重派副作用；既有 lease/fencing、R1～R3 的已知检查点恢复继续复用。

| 角色 | 本阶段沿用的行为 |
| --- | --- |
| Owner | 可启动，可取消项目内运行，读取安全详细信息 |
| Editor | 可启动，仅可取消本人创建的运行，读取安全详细信息 |
| Admin / Viewer | 项目内只读运行摘要，不启动/取消，不读取私有 Definition/成功 JSON 输出 |

所有入口服务端再授权；跨项目/非法 Canvas/Run 拒绝。账号切换以 authEpoch 丢弃迟到响应；权限拒绝清除 Run 明细与输出。Local 不请求 Server 执行；测试 Fake 不是生产注册入口。

## 获批 EX 矩阵实际覆盖

| 验收行 | 证据与断言 |
| --- | --- |
| EX-01 | 新专项 Server + Chrome：固定旧版本/不可变快照/另一 Canvas v2；G02 与 C02-02 完整回归 |
| EX-02 | Server Fake 多节点含三类边、Reference 环；Chrome all/single/dependencies；既有 R1 scope/输入专项 |
| EX-03 | 新专项普通对象/缺节点/混版本/生产能力拒绝无 Job；既有 B03、C02-01/G02 图/端口/归档/Registry 拒绝 |
| EX-04 | PG 同键并发四次只一 Run、不同载荷 409；控制器响应丢失后显式同键恢复；Chrome 实际点击/刷新不重复 |
| EX-05 | Chrome Worker 离线 Pending、刷新/历史/旧 Revision；控制器分页保持；既有 R1 cursor 项目过滤测试 |
| EX-06 | queued/running 取消与 Worker 确认、权限/revision、retry 503、unknown 拒绝；独立 Worker SIGKILL 恢复与 R1～R3 |
| EX-07 | HTTP 四角色输出投影与跨项目；Chrome Admin/Viewer/Editor；控制器迟到响应/作用域；G01 账号切换回归 |
| EX-08 | Chrome 真实 Local 门禁及原 Local 创作/连接回归；不隐式执行或改历史数据 |
| EX-09 | 新 Chrome 窄屏/键盘/缩放与节点状态；既有 C02-00/G01/C02-02 Chrome 再回归，覆盖连接/编辑/撤销与本地素材 |

## Chrome 与完整回归

连续两轮完整回归均已退出成功，代码指纹相同：`10a5e76f2115d26dba965f967453277f366aebda48017a69f1489c81aa13b4e4`。完成时间（UTC）：2026-11-12T11:29:45.832Z。测试执行数包含套件间重叠与 Node 父测试，不是去重后的用例数；不沿用上一阶段每轮 849 的历史数字。

| 测试命令组 | 第一轮通过 / 执行 | 第二轮通过 / 执行 |
| --- | --- | --- |
| unit | 490 / 490 | 490 / 490 |
| postgres | 276 / 276 | 276 / 276 |
| C01 | 5 / 5 | 5 / 5 |
| G01 | 18 / 18 | 18 / 18 |
| C02-01-G02 | 18 / 18 | 18 / 18 |
| C02-02 | 11 / 11 | 11 / 11 |
| C02-03 | 28 / 28 | 28 / 28 |
| R1 | 21 / 21 | 21 / 21 |
| R2 | 24 / 24 | 24 / 24 |
| R3 | 29 / 29 | 29 / 29 |
| R4 | 1 / 1 | 1 / 1 |
| **合计** | **921 / 921** | **921 / 921** |

每轮失败 **0**、跳过 **0**、取消 **0**。每轮 Typecheck、Lint、Build、`git diff --check` 共四项检查全部退出 0。完整命令、耗时、实际 TAP 数量和代码指纹见 [两轮机器结果](c02-03-evidence/regression-results.json)；原始逐命令与 Chrome 日志归档为 [validation-logs.tar.gz](c02-03-evidence/validation-logs.tar.gz)，原临时日志路径也保留在 JSON。执行代码改动清单与前后哈希见 [source-hashes.json](c02-03-evidence/source-hashes.json)。无测试启动、超时或中途退出冒充通过。

真实 Google Chrome headless / CDP，连接 Vite → HTTP API → PostgreSQL → 独立 Worker，使用隔离 profile 和合成项目：

| 浏览器验证 | 实际结果 / 证据 |
| --- | --- |
| C02-03 执行交互 | **23/23**，失败 0、跳过 0、未捕获异常 0；[明细](c02-03-evidence/browser-results.json) |
| C02-02 原交互回归 | **23/23**；Server/Local 连线、G02、键盘、撤销、移动/缩放、冲突恢复、权限、素材与项目隔离；[本轮独立结果](c02-03-evidence/baseline-c02-02/browser-results.json) |
| G01 原脚本 | 退出 **0**：账号切换/延迟响应、降权、Admin/Viewer 投影、Editor 保留图、退出、窄屏；[补充脚本结果](c02-03-evidence/baseline-browser-results.json) |
| C02-00 原脚本 | 退出 **0**：绑定、刷新、固定 Revision/G02 与 Viewer 边界；同上机器结果。原脚本无逐项计数，不虚构新增用例数 |

桌面与 390×844 窄屏截图经实际查看：[桌面](c02-03-evidence/server-desktop.png)、[窄屏](c02-03-evidence/server-narrow.png)。原 C02-02 浏览器脚本仅在临时 stdin 装配中调整根相对 import 和证据输出目录，逻辑及原文件未修改；历史证据目录原样保留。为避免 Vite 文件监听触发页面重载，最终浏览器验证与文件写入/回归证据更新顺序执行。


## 发现、修正与限制

首个候选全回归在 PostgreSQL 套件发现新测试的 Revision 时序竞态：Editor 刚创建 Run 即读取 pending revision，Worker 启动后以旧 revision 取消被正确拒绝。该候选 PG 274 通过、2 失败、0 跳过（同一子测试失败计入父测试）。修改测试为等待权威 running 后取消，未放宽 Server 并发保护；专项复验 28/28 后重新启动完整两轮，不把旧候选视为第一轮通过。[候选记录](c02-03-evidence/regression-initial-candidate.json) 保留。

旧 G01 Chrome 首次补充回归被并行写入回归 JSON 触发 Vite 自动刷新打断，不能计通过；浏览器补充复验改为在完整回归/文件写入结束后顺序执行，历史证据不覆盖。

本阶段未解决：生产 Workflow Executor 未启用、Local v2 无 Runtime、Run/Node Retry lineage、unknown 人工对账、外部资产输入配置 UI、大图/长稳与生产 SLA。前四项按既有获批范围显式门禁，不能据 Fake 验收声称真实生产就绪。D1/GD-02、C02-04、E1、C03、D2 与 Studio Backlog 均保持各自阻断/开放状态。无新数据迁移、无删除历史、无 Approved 契约修改、无提交/推送/合并。

## 最终文档与保护检查

8 份规划/实施文档共 166 个本地链接及锚点有效；8 个当前 C 编号唯一，5 个历史 Superseded 保留；7 环节/6 条依赖无循环。三份计划的 42 个必要章节、30 项 EX/AS/E2E 行保留，后续 AS/E2E 未计通过。`git diff --check` 与所有本轮新增/修改文本的显式尾空白检查通过（包含未跟踪文件）。

按本轮开始前哈希快照核对，只有报告列明的 15 个既有文件修改，新增源码/测试及证据均限本阶段；Approved ADR/Graph Contract、其他契约、历史测试结果及全部无关未提交文件未变，无文件被删除。最终代码指纹与两轮回归记录相同。Notion 只读，未提交/推送/合并，未执行真实付费调用或生产数据迁移。

## 验收申请

获批 EX-01～09 的 Server Fake / Local 能力门禁范围已有实际证据，连续两轮完整回归及 Chrome 复验均通过。提交完整报告供产品负责人确认阶段验收；当前仍为 Approved / In Progress，等待确认，不自行宣布阶段 Approved / Closed，不进入 D1。最终文档/链接/历史保护检查见 [delivery-checks.json](c02-03-evidence/delivery-checks.json)。
