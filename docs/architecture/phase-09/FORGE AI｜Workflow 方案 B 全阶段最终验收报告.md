# FORGE AI｜Workflow 方案 B 全阶段最终验收报告

验收日期 2026-11-20（北京时间）。候选范围为阶段 A、B、C、D1、D2，使用开始验收时的本地工作区快照。报告以本轮实测为准，引用历史材料时注明适用版本。测试使用合成账号、数据和媒体，写操作限于隔离测试环境。供应商检查只发送 GET，请求次数为 Text 生成 0、Image 生成 0。

| 决策项 | 结论 | 依据 |
| --- | --- | --- |
| 产品功能 | **有条件通过** | 项目画布 Text 核心闭环、历史、B/D、复用与输入更新提示实测通过。新版 Image 完成隔离执行和持久化。W02/W03 Chrome 全路径、部分画布交互及真实模型仍缺通过证据。 |
| 工程稳定性 | **有条件通过** | 当前 Scheduler、当前 Registry、迁移 034 和隔离 Linux 媒体通过。旧 Registry 消费新版任务失败。全量测试有基线失败，正式 Promotion 超时场景有已知问题。 |
| 生产启用 | **不通过** | 正式目标 Linux、实际消费者版本清单、034 记录、项目能力开关、私有对象存储、Worker 身份和端到端真实调用均缺本轮证据。 |
| 最终统一合并 | **暂不具备** | 归整候选改动，明确队列版本启用方案，并关闭或正式裁定回归失败后，才能给出统一合并结论。 |

## 1. Git 与工作区状态

- 主工作区分支 `codex/workflow-detail-and-resolution`，HEAD `69751969bdfabb736316aef798ba32102e3fdcc5`。只读 `git ls-remote` 验证远端同名分支指向同一 SHA。远端 `main` 是 `877218c168e158ca258e28d721996003f92fc91b`（#43），与 HEAD 各有一个独有提交，两个已提交文件树相同。本地 `main` 为 `61aa4f1`。第一次远端查询被失效的本机代理阻断，单次直连重查成功。
- 开始时跟踪文件修改 93 个（4,192 行增加、1,041 行删除），未跟踪文件 97 个，暂存 0。迁移 034、托管 Output 模块及 B/C 专项测试包含未跟踪文件，单测候选从实际工作区复制。工作区另有游戏引擎、技能训练和 UI 改动，统一提交前需要审查纳入范围。
- 找到 14 条 Git Worktree 记录。可访问的 3 个为主工作区、`codex/canvas-figma-ui`（`9fbfd35`，2 个修改、3 个未跟踪、0 暂存）和 `codex/agent-training`（`09fea52`，干净）。11 条记录指向不存在的路径，分支分别为 `codex/forge-cloud-entry`、`codex/w01-canvas-text-workflow`、`codex/w02-direct-canvas`、`codex/w03-output-promotion`、`codex/workflow-mvp-gap-audit`、`phase09/image-promotion-l2-gate`、`codex/p0-02b-image-promotion-audit`、`codex/p0-02b-pr-b1`、`phase09/p002b-pr-b2-recovery`、`phase09/p002c-mvp-recovery`、`phase09/p002d-l2-minimal-acceptance`，工作区内容未验证。
- 主工作区交付文件为本报告。业务代码、暂存区和 Git 分支保持原状。构建、测试夹具调整、数据库和浏览器均在隔离快照或新测试资源中运行。原有容器、工作区和生产服务保留原状态。未提交、合并、创建 PR 或部署。

## 2. A、B、C、D1、D2 产品验收矩阵

| 阶段 | 实测通过 | 范围和缺口 |
| --- | --- | --- |
| A · Input 与合同 | Text / Image 选择。保存 Text、清空与恢复。上传 Image、替换、选择固定资产、切回 Text 恢复原文。保留原连线及不兼容状态，错误类型阻止执行。 | Chrome 阶段 C 与 A 输入校验/草稿单测。真实图片参考派发未验证。 |
| B · Output 核心 | 第一次成功才锁 Text/Image 类型。失败、取消和未知结果保留原结果。查看、切换历史。B 原位迭代、D 新实例和独立历史。关联固定 Slot 驱动后续执行。 | Text 与 Image 使用隔离 Provider。Chrome 实际交互覆盖 Text 继续创作。Linux 覆盖 Image 基准、分支失败后恢复和固定版本。 |
| C · 画布创作 | 用户主动执行、项目画布横向与纵向连接、多 Input，连接更改、历史改选、下游提示与手动重跑。390px 可打开已提交结果和相同 DAG，刷新恢复。 | 当前 Chrome 阶段 C 通过。旧 C02-03 浏览器回归另有入口问题，见统计和问题清单。 |
| D1 · 复用和编辑 | 重复放置、跨画布、移除重放、幂等和事务回滚。新 Output 独立且历史为空。Chrome 托管 Image 2K 保存、重新打开、维持 Manifest；Linux 验证首次成功和锁定后的编辑。固定 AssetVersion 复制、Definition revision 隔离。 | 跨画布由独立 Canvas fixture 验证。既有正式孤立绑定数量未验证。 |
| D2 · 输入变化 | 固定 Text、Image AssetVersion 和已消费的画布来源比较。只改变真实消费者状态。恢复原值清除提示。原结果和历史保留，保存与读取不自动入队。显式重跑用新快照。 | API/PostgreSQL、定向单测与 Chrome。Image 差异验证到定版输入比较和 Linux 隔离执行，未调用真实 Provider。 |

证据见 [输入校验](../../../scripts/workflow-canvas-input-validation.test.mjs)、[输入草稿](../../../scripts/workflow-input-draft.test.mjs)、[阶段 B](../../../scripts/workflow-canvas-output-b.test.mjs)、[阶段 C](../../../scripts/workflow-canvas-output-c-browser.test.mjs)、[D02 管理](../../../scripts/d02-management.test.mjs)、[D2 状态比较](../../../scripts/workflow-output-sources-updated.test.mjs)。

## 3. 数据一致性

| 项目 | 结果 |
| --- | --- |
| Output 身份与当前结果 | 034 的主键、活跃对象/逻辑节点唯一索引与当前结果外键已应用。阶段 B 验证来源 Run、成功 Attempt、已发布 Slot 和实例归属，以及过期选择冲突。 |
| 历史与输入快照 | 阶段 B 验证不可变结果、固定输入和执行中改选历史的保护。历史采用不同版本会影响真实下游消费者。B 与 D 历史各自追加。旧 AssetVersion head 前移不改变冻结引用。 |
| 增量状态 | 输入改动、消费边断开会标记更新，恢复原输入清除提示。布局、未消费的边与其他 Definition revision 不误报。间接依赖在上游真正采用新 Slot 后才提示。 |
| 幂等、并发与失败 | 同键重复请求回到原结果，异请求冲突。并发领取、取消、失败保留、租约及 fencing、Slot 已发布后的恢复均有实测。重复提交或失去响应后恢复不会多派发。 |
| 重试边界 | 显式再次执行、安全检查点恢复通过。外部结果未知维持暂停或不确定状态，不自动重放。普通运行的 Run/Node Retry 未开放，受现有保护；不能据此认定有通用节点重试。 |
| 旧数据回读 | 033 的旧普通 Run、其节点与固定 AssetVersion v1 在 034 后通过当前 HTTP 读取。旧 `output.canvas@1` 仍写回。旧 Attempt 可通过节点详情读取；无 Slot 历史在主结果区的呈现范围仍需核对。 |

## 4. Workflow 复用

| 场景 | 实测结果 |
| --- | --- |
| 同画布重复放置、不同画布放置 | 通过。重复放置和独立画布实例均可执行，继承配置，选中结果为空、历史为空、类型未锁。 |
| 移除再放置 | 通过。原活跃实例退役且保留历史。重新放置生成独立实例。 |
| 同键重放和失败重试 | 通过。返回原回执。注入实例初始化失败会回滚放置，随后仍可用原 key 重试。浏览器的丢失放置响应恢复有历史 D1 证据，本轮新跑覆盖 API 事务与回执。 |
| Manifest 配置和定版资产 | 通过。保存托管 Image 2K 后规范化 Manifest 仍属原托管家族，旧 Definition 可读。Asset head 更新后同项目副本仍使用 v1。错配、越权、跨项目引用受拒绝。 |
| Definition revision 隔离 | 通过。目录 head 推进时既有绑定保持固定 revision。显式保存只更新对应画布，其余绑定与旧快照保留。 |

## 5. Worker 兼容性

| 实际消费或相关组件 | 当前隔离验证 | 生产取证 |
| --- | --- | --- |
| Workflow Scheduler / 当前 Registry | 通过。新版 `canvasOutput.version=1` 执行快照、Definition schema v2、精确匹配 Registry/Executor/Adapter，Text 与 Image 各自完成 Slot 和历史提交。 | 所有实际运行副本版本未验证。 |
| API 进程内轮询器 | 当前正式装配的 W01、阶段 C 托管 Text 和 P0-03A 普通 Image 通过。当前托管 Image 的新合同由当前 Scheduler 另行实测。`--api-only` 控制静态交付，Worker 的启用由独立配置控制。 | API 共址进程是否启用取任务、其构建及新版托管 Image 完整运行未验证。 |
| 独立 Workflow Worker | B05-R1/R2/R3 通过普通执行、竞争领取与恢复。在隔离 Linux 新增临时探查，用单独 PID 加载当前 `createD2TextRuntime` 和 Scheduler，分别领取、一次派发并提交托管 Text 与 Image。 | 正式独立启动单元、进程 UID、构建 SHA 和服务注册未验证。 |
| 旧 Registry + 当前队列 | **不兼容，已复现。** 旧 Registry 可领取新版任务，解析新版绑定时报 `executor_unavailable`，Run 失败、Provider 派发 0、无新历史。领取 SQL 范围没有绑定版本筛选。 | 混合版本发布为阻断项。 |
| TokenBox Provider Adapter | 合成响应的路由、请求字段、产出映射、权限与持久化覆盖。Text/Image 的真实目录只读核验均通过。 | 正式 Worker 身份访问供应商、真实生成与结果回读未验证。 |
| Promotion Worker | 独立 systemd unit、Broker、Ingress、Decoder、私有存储和权限已运行。正常路径、OOM 和进程崩溃场景通过，超时分类失败，夹具提前停止。 | 正式 UID、socket、配置、隔离目录和权限未验证。 |

[API 进程装配](../../../server/src/index.ts) · [领取与恢复](../../../server/src/modules/workflow-runtime/persistence.ts) · [Scheduler](../../../server/src/modules/workflow-runtime/scheduler.ts) · [Executor Registry](../../../server/src/modules/workflow-runtime/executor.ts)

## 6. 迁移 034

**Linux PostgreSQL 17.11 隔离验证通过。** 取当前 HEAD 的 033 运行时写入旧 Definition、Canvas、成功 Run、输入快照、Slot 和两个 AssetVersion。执行 3 次并发迁移，仅追加一条 034 记录。核对旧 29 条迁移与当前 30 条迁移的 checksum、旧记录逐条相同、新表空且无回填，并用当前 API 从同一隔离库回读旧 Run、节点、AssetVersion v1。另用独立空库迁移，完整记录与升级后相同。

034 SHA-256 为 `79b159db992c45e352e24e1bf3a6601cfd71e286cc40395bf87085327e2c0992`。阶段 B 另覆盖实例生命周期、历史保护和写入回滚。正式数据库是否已应用 034、校验和、库角色和存量异常绑定未验证。正常服务启动需由部署流程显式应用迁移。

[迁移 SQL](../../../server/src/persistence/migrations/034_workflow_canvas_outputs.sql) · [迁移执行器](../../../server/src/persistence/postgres.ts)

## 7. Linux 媒体验收

| 检查 | 本轮结果 |
| --- | --- |
| 环境 | Docker Desktop LinuxKit 6.12.76 arm64，Node 22.23.5，PostgreSQL 17.11，独立 RustFS，Linux cgroup v2。内部网络隔离，无真实模型或正式桶。 |
| 媒体隔离目录 | 实测独立、可写委派 cgroup，启用 `memory`、`pids`。普通测试容器与正式 systemd 夹具各用自己的组和配额，Decoder 与 Promotion ingress 由相应进程身份运行。 |
| 存储、解码与回读 | PostgreSQL/RustFS 套件验证私有对象 PUT/GET，D1 Linux 验证 PNG/JPEG 解码和多端口提交。新版 B 使用合成图片与存储 fixture 验证私有引用、固定图片 Slot、历史和回读。P0-03A 的 Provider 和 Promotion peer 为 fixture。 |
| 旧媒体落图 | 阶段 B 真 Linux 三项媒体用例全部执行，验证旧写回回执、固定 AssetVersion、Image 精确 Slot 与历史。没有以 Mac 跳过替代 Linux。 |
| 正式 Promotion 夹具 | 在独立 Linux 以正式 systemd unit 跑通正常、OOM 和崩溃路径。超时子项在约 30 秒时返回 `Unknown`（期望 `Timeout`）并触发故障隔离。同次运行的后续并发和监控场景未执行。 |
| 生产目标环境 | **未验证。** 本轮能确认的是本机隔离 Linux。缺少可核实的 FORGE 生产 SSH/运行入口、运行消费者清单、真实运行身份和私有桶访问证据。 |

## 8. Text / Image Provider

| 验证项 | Text | Image |
| --- | --- | --- |
| 本机服务端配置 | 本机配置存在角色凭据和模型 `gpt-6.1-sol`。Workflow Text 开关已配置开启。 | 本机配置存在角色凭据和模型 `gpt-image-2.6`。Workflow Image 与多参考开关已配置开启。 |
| 免费连通和模型目录 | 用 Text 角色从本机访问 `GET /v1/models`，HTTP 200、模型存在。 | 用 Image 角色从本机访问同一目录，HTTP 200、模型存在。 |
| Worker 身份 | 隔离测试记录独立 Worker PID、提交与恢复。目标生产服务身份和同身份网络连通未验证。 | Linux systemd 验证 ingress 与 decoder 的专用身份。目标生产身份和同身份供应商连接未验证。 |
| 输出写入、回读、Promotion、AssetVersion | Text fixture 完成 Slot 到固定 AssetVersion 和历史回读。 | Linux fixture 完成合成图片写入与回读，正式 Promotion 夹具成功路径与 Image AssetVersion 有隔离证据。 |
| 真实生成 | **待授权，0 次。** 历史 P07 调用仅供参考。 | **待授权，0 次。** 历史 P0-03B 早于本候选，仅供参考。 |

计划的最小付费验证为 **Text 1 次**（`gpt-6.1-sol`，短提示，最多 64 输出 tokens）及 **Image 1 次**（`gpt-image-2.6`，1024×1024，单张，不带参考图），两项均在真实执行身份、私有输出存储和回读条件准备后进行。公开价格 GET 本轮返回 HTTP 200。Text 记录 `model_ratio=1`、`completion_ratio=5`，Image 为固定价格字段 `model_price=0.14`。公开响应缺少可确认的币种、基础费率和账户实扣规则，预计开销口径为 **1 次短文本 token 计费 + 1 次图片固定价计费，现金金额待确认**。超时或掉线仍可能扣费，可能留下结果未知的 Invocation。授权应明确模型、各 1 次和可接受金额，结果未知时先核对账单和原 Invocation。

[TokenBox 公开价格](https://tokenbox.you/api/pricing) · [P07 历史用量](../../audits/p07-live-provider-validation/invocation-usage-report.md) · [P0-03B 历史真实图片](p0-03b-real-image-generation-acceptance.md)

## 9. 浏览器与画布

Chrome 158.0.8127.37，使用临时 profile、本机回环 Vite/Server 与独立测试数据。以 Industrial Creative / impeccable 产品界面基线观察菜单、键盘、可读状态、窄屏与恢复。

| 覆盖项 | 结果 |
| --- | --- |
| 水平、垂直与混合连接，多 Input | 当前阶段 C Chrome 拖接和多输入实际通过。几何定向 3/3 覆盖水平、垂直、斜向、旋转和缩放。其他旧连接夹具的结果独立记录。 |
| B/D、历史改选、手动重跑、更新提示 | 当前阶段 C Chrome 通过。验证真实 DOM 交互及 Run/Slot 的服务端状态，包含保存后、恢复原输入及手动重跑后的提示。 |
| 本地画布导入、多选和刷新 | Chrome 系统文件选择入口、多个文件投放、缩放坐标、PNG/JPEG/WebP/GIF/SVG 浏览器解码、重开后回读均通过。使用 CDP 注入文件和桌面文件拖放事件。 **从 Finder 实际按住文件拖入窗口未验证。** |
| 项目画布 Image | 阶段 C Chrome 通过 PNG Input 上传、替换、现有固定资产选择和预览。项目上传 API 另覆盖 JPEG/WebP 等格式，项目浏览器逐格式导入未完整实测。 |
| 私有草稿 | W02 HTTP 通过隔离 RustFS PNG 上传、回读与资产化。临时 API 探查使用完整 JPEG/WebP 文件，通过 2 MiB 接受、2 MiB + 1 字节拒绝且不创建草稿。W02 Chrome 全路径未通过。 |
| 关闭下拉菜单 | 本地 Chrome 选择「导入」后文件菜单关闭已核对。私有草稿 Escape 后重新打开文件菜单的全链路在 W02 卡在文件选择器。跨菜单的外部点击关闭未单独确认。 |
| 自动居中、横竖画幅动效 | 代码包含对运行中边界和新产出调用 `fitSelection`、重开时避免历史跳转，以及按 slot 宽高铺设加载动效。当前 Chrome 没有可靠实测自动居中坐标、横/竖两种画幅或减少动效行为，列为未验证。 |
| 390px、刷新和重新打开 | 阶段 C 和 W01 在 390px 通过，覆盖已提交历史和同一 DAG/普通 Text 结果的恢复。W03 素材预览关闭与 W02 私有草稿的全路径在本轮无通过证据。 |

[阶段 C Chrome](../../../scripts/workflow-canvas-output-c-browser.test.mjs) · [本地导入 Chrome](../../../scripts/canvas-c2-browser.mjs) · [草稿限额](../../../server/src/modules/server-mode/canvas-draft.ts) · [生成覆盖层](../../../src/components/canvas/CanvasGenerationOverlay.tsx)

## 10. 自动化回归统计

Node 统计包含父测试，跳过与取消独立计数。合跑与定向复跑存在交叉，各行结果不可直接累加。CLI Chrome 脚本以单次执行为 1。运行日志保存于本机临时目录 `/tmp/forge-final.b3LQnx/logs`，包含隔离测试标识。

| 测试或检查 | 总数 | 通过 | 失败 | 跳过 | 取消 | 失败原因 / 已知状态 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Typecheck | 1 | 1 | 0 | 0 | 0 | Node 24.18.0，隔离快照 |
| Lint | 1 | 1 | 0 | 0 | 0 | 同上 |
| Production Build | 1 | 1 | 0 | 0 | 0 | 同上 |
| Linux 全量首次，`scripts/*.test.mjs` | 720 | 707 | 9 | 4 | 0 | P0-03A 库名不符。有 3 组老媒体夹具缺父进程 S3/配额。P09-D 两项合同断言失败，含 1 个父用例。四个 Chrome/专项入口在 Linux 未配。 |
| Linux 全量复测主要分组 | 708 | 704 | 0 | 4 | 0 | 修正独立库名与隔离媒体配置，将 P09-D 移至相同环境单跑。四个跳过是 W01/W02/W03/C，见下面 Chrome 统计。 |
| Linux 全量复测汇总（上组 + 下行 P09-D） | 721 | 714 | 3 | 4 | 0 | 当前候选的同条件 Linux 结果。Chrome 在下表单独统计。 |
| P09-D 本候选，单独同条件复测 | 13 | 10 | 3 | 0 | 0 | 两项断言及父用例失败。在 HEAD 以相同 Linux 媒体条件重现，属基线问题。 |
| P09-D HEAD 对照 | 13 | 10 | 3 | 0 | 0 | 与本候选同两项。另一次关闭 cgroup 的诊断为 12 总、0 通过、10 失败、0 跳过、2 取消，该场景缺实际图片执行测试所需环境。 |
| PostgreSQL/HTTP 集成 `npm run test:postgres` | 283 | 283 | 0 | 0 | 0 | 含 B01–B05-R1、C01/C02、权限和私有存储。 |
| 多 Worker B05-R2 | 25 | 25 | 0 | 0 | 0 | 独立进程、竞争领取与恢复。 |
| 基础设施恢复 B05-R3 | 29 | 29 | 0 | 0 | 0 | 独立 PostgreSQL/RustFS、故障注入、自有资源清理。 |
| 并发性能 B05-R4 | 1 | 1 | 0 | 0 | 0 | 既有隔离性能矩阵，合成执行器。 |
| 阶段 A / D1 / D2 定向单测 | 11 | 11 | 0 | 0 | 0 | 输入验证 3、输入草稿 3、Manifest 2、来源差异 3，取自全量复测。 |
| 阶段 B / D1 / D2 Linux + 独立 Worker 探查 | 12 | 12 | 0 | 0 | 0 | 阶段 B 原 11 项全过，加独立当前 Worker 的两类托管 Output 测试 1 项。旧 Registry 反例按预期复现。 |
| P0-03A Linux | 2 | 2 | 0 | 0 | 0 | 正确隔离库名后通过，使用桩 Provider。 |
| 034 Linux 定向探查 | 1 | 1 | 0 | 0 | 0 | 初次探查误把迁移编号 033 当作 33 个文件，改按最新编号和真实文件数量校验。 |
| 正式 Promotion 首次 / 媒体配置补齐后 | 1 / 9 | 0 / 7 | 1 / 2 | 0 / 0 | 0 / 0 | 首次缺 S3 配置，复测在 `timeout` 与父测试失败。后续场景未登记为测试，提前停止见日志。历史已知。 |
| 阶段 C Chrome 首次 / 复跑 | 1 / 4 | 0 / 4 | 1 / 0 | 0 / 0 | 0 / 0 | 首次 CDP `Page.navigate` 超时，复跑通过。 |
| W01 首次 / 复跑 | 5 / 5 | 3 / 5 | 2 / 0 | 0 / 0 | 0 / 0 | 首次临时截图目录缺失，补目录后 1440px 与 390px 全过。 |
| W02 首次 / 二次 / 三次 | 4 / 4 / 4 | 2 / 2 / 2 | 2 / 2 / 2 | 0 / 0 / 0 | 0 / 0 / 0 | Chrome `Network.clearBrowserCookies` 超时两次。一次进入空草稿后，`native file chooser` 超时。API 子项均通过。 |
| W03 首次 / 二次 / 三次 | 3 / 3 / 3 | 1 / 1 / 1 | 2 / 2 / 2 | 0 / 0 / 0 | 0 / 0 / 0 | 首次为截图目录缺失，后两次 CDP 清理 Cookie 超时。Text Promotion API 均通过。历史预览关闭超时本轮未运行到。 |
| W02 临时文件格式与边界探查 | 4 | 4 | 0 | 0 | 0 | 独立测试库，PNG/JPEG/WebP、2 MiB 边界与私有桶回读。 |
| 本地 Chrome C2 / C3 / 文件格式复跑 | 3 | 3 | 0 | 0 | 0 | 文件格式探查首次 1 总、0 通过、1 失败，Vite 动态模块加载超时。串行复跑通过。 |
| 旧 C02-03 Chrome 普通 / 三节点模式 | 2 | 0 | 2 | 0 | 0 | 分别找不到「画布」入口和旧锚点选择器。当前阶段 C 的实际连接及 HTTP Worker 仍通过。是否为历史问题未验。 |
| F1 Workflow Chrome | 1 | 0 | 1 | 0 | 0 | 等待审批决策保存超时，历史状态未对照。 |
| Canvas History Chrome | 1 | 0 | 1 | 0 | 0 | 等待 Local Mode 启动超时，历史状态未对照。 |
| 旧 C02-02 Chrome 首次 / 重跑 | 2 | 0 | 2 | 0 | 0 | 首次认证注册 503（临时库尚未初始化）。应用迁移后，等待登录页超时。未进入旧场景的连接断言。 |

## 11. 问题清单与最小修复建议

| 优先级 | 问题与复现 | 最小处理建议 |
| --- | --- | --- |
| P0 | **队列存在混合 Registry 风险，本轮复现。** 通过项目画布创建托管 Output，发起显式 `generate` 保持排队，再启动只含旧普通 Manifest/Executor 的 Scheduler。旧消费者成功领取，Run 失败，未派发 Provider，当前结果仍空。 | 发布前清点同队列所有 API 轮询器和独立进程，并统一其版本后再开新版命令。需要允许滚动混部时，先让领取按兼容合同分流，并加混部回归。 |
| P0 | **生产证据缺失。** 本轮未取得可确认归属的生产入口。实际消费者、cgroup 委派、034、正式桶和 Provider 连通尚无证据。 | 在已确认的目标环境核对每个取任务进程的构建 SHA、Registry、UID 和队列，记录迁移 checksum、项目 capability、真实私有桶访问和 Promotion socket。正式环境先执行只读核对。付费验证单列审批。 |
| P1 | **Promotion 超时分类，历史已知且本轮复现。** 空白隔离环境配置正式 unit 与 RustFS，运行 `run-isolated.sh formal`。测试 `timeout` 超过约 30 秒，Broker 记录 `monitor_unavailable`，最终为 `Unknown`。同轮后续场景提前停止。 | 核对监控请求与解码执行截止时间的预算，保留监控不确定时的隔离路径。补回超时、并发以及监控不确定矩阵的证据。 |
| P1 | **P09-D 两个旧合同断言，HEAD 与候选同现。** 在有真 cgroup 的独立库跑 `scripts/p09-d-model-safety.test.mjs`。D01-A 的通用 Run 收到 202，断言期望 422。D01-B 的断边后 preflight 收到 200，断言期望 422。两次各 10 通过、3 失败。 | 先明确普通 Image 的通用入口与缺失参考边的当前支持规则。应拒绝的路径收紧校验。现有行为若符合产品约定，则更新对应断言，并保留跨项目及未授权验证。 |
| P1 | **W02/W03 Chrome 全路径未通过。** 新 profile、独立库运行原测试。W02 复现清理 Cookie 超时及空草稿的文件选择器等待超时。W03 复现清理 Cookie 超时，未跑到历史已知的素材预览关闭问题。API 子项通过。 | 先用同版本 Chrome 单独确认 Cookie 清理、焦点、Esc 后菜单与文件选择事件。用真实点击复核素材预览关闭与返回，分别记录桌面和 390px。 |
| P1 | **旧 Chrome 夹具失败与画布覆盖缺口。** C02-02 登录、C02-03 入口或锚点、F1 审批及 Canvas History Local 启动未通过。实际 Finder 拖放、自动居中、双画幅动效、项目浏览器逐格式导入仍未验证。 | 将旧夹具导航对齐当前页面入口，先比对 HEAD 再判断回归。以两个真实画幅的隔离生成检查视口中心、动效与减少动效，并完成 Finder 手动拖放和生产等效窄屏复核。 |
| P2 | **旧历史与异常孤立绑定的生产范围未知。** 旧 Run 和绑定在隔离升级后可读。历史审查记录了无 Slot 旧 Attempt 在主结果区可能漏显，D1 也没有批量补注册。 | 在获准的只读生产审计中统计受影响记录，再决定是否补显示或通过显式保存/重放恢复。保留旧回执、绑定与历史。 |

Promotion 历史证据见 [PR-B2 故障矩阵](p0-02b-image-promotion/pr-b2/03-formal-failure-matrix.md)。W03 素材预览历史证据见 [阶段 D1 验收](workflow-stage-d1-acceptance.md)。

## 12. Notion 同步建议

将本报告放入现有 Workflow 方案 B 页面，产品、工程与生产分别保留本报告状态。同步 A、B、C、D1、D2 的实测范围、候选 HEAD、034 SHA-256 和 0 次付费派发。保留失败与跳过数字、Linux 隔离和正式目标环境的区别。将旧 Registry、Promotion 超时、W02/W03 Chrome 与正式环境取证记录为发布门槛，另列付费授权待办。当前回合未写入 Notion。

**验收停止点**。报告已交付。生产启用与最终统一合并继续待定。
