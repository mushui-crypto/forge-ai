# FORGE AI Game Runtime 与 Sandbox 首轮技术方案

**2026-11-20 · 待确认**

建议从现有 Phaser 起步工程验证 Web 2D 闭环。Game Agent 通过项目工具创建和修改工程，固定使用的资产版本，处理一次真实运行失败，再交付可试玩的构建和可重建的源码。FORGE API 负责授权、记录和协调，独立的一次性 Sandbox 负责构建与浏览器执行。引擎和 Sandbox 供应商都通过窄接口接入，待实测后决定是否启用。

## 1. Runtime Readiness Audit

审计基线为 `6975196` 及 2026-11-20 的当前工作区。Godot、Phaser、Cocos Creator 起步工程及其入口来自工作区里的未提交改动，发布状态待确认。部署判断基于仓库配置和验收记录。

| 领域 | 当前工作区的能力 | 游戏闭环缺口 |
| --- | --- | --- |
| 工程起步 | Server Mode 有项目授权的模板 ZIP 下载。固定模板包含 `forge-game.json`。本地 CLI 可初始化源码并调用宿主工具构建。 [目录](../../src/game-engines/catalog.ts#L1) · [路由](../../server/src/api/business-router.ts#L197) · [打包](../../server/src/modules/game-engines/starter.ts#L29) · [CLI](../../scripts/game-engine.mjs#L24) | 无持久化游戏工程、文件 revision、构建产物记录和云端构建。本地 CLI 以宿主身份运行工具链，仅适用于可信工程。 |
| 本地预览 | Local Canvas 已有 `srcdoc`、CSP、`sandbox="allow-scripts"` 的单文件预览。原型生成适配器仍指向旧 `/api/ai/structured`，当前 Server 拒绝 `/api/ai/*`。 [画布](../../src/components/canvas/CanvasWorkspace.tsx#L107) · [适配器](../../src/ai/tokenbox-adapter.ts#L64) · [Server 入口](../../server/src/index.ts#L108) | 无工程级资源加载、构建验证或托管预览链路。 |
| Asset 与导出 | Server 已有项目级 AssetVersion、Material、私有 S3 兼容对象、短时签名、上传验真和删除引用检查。Workflow 已有固定版本图片读取与摘要校验范例。现有业务导出以 Asset/Version 为输入。 [领域类型](../../src/infrastructure/repository/domain.ts#L10) · [固定图片源](../../server/src/modules/workflow-runtime/asset-image-source.ts#L13) · [Storage Service](../../server/src/modules/storage/service.ts#L110) | 游戏 revision 的素材引用保护、可移植映射、源码和静态产物交付需要补齐。 |
| Agent、Task 与 Run | Server Agent 有版本化工具白名单、任务确认及 TaskRun、队列与恢复。P05 Local 的 `BuildResult` 属于模拟能力。 [服务端工具](../../server/src/modules/agent-runtime/server-tool-contract.ts) · [Agent 编排](../../server/src/modules/agent-runtime/orchestrator.ts#L139) · [本地执行模型](../../src/execution/domain.ts#L40) | 无 Game Runtime 工具、引擎文件补丁操作、构建/测试子任务和可验证的交付凭证。 |
| Workflow Runtime | Server Workflow 有定义/输入快照、版本化执行器、持久队列、取消及节点输出。现有 Worker 带租约、心跳和 fencing token。 [执行快照](../../server/src/modules/workflow-runtime/persistence.ts#L38) · [执行器](../../server/src/modules/workflow-runtime/executor.ts#L25) · [租约](../../server/src/modules/worker/lease.ts#L3) | 当前无游戏执行器。游戏试点可先由 Agent 使用同一应用端口，Workflow 节点及其重试语义待有调用需求时设计。 |
| 部署与验证 | Node HTTP 进程装配 Agent 与 Workflow 轮询器。仓库有 PostgreSQL 与 RustFS 本地测试 Compose、HTTPS 反代说明、Chrome/CDP 验证脚本。单台私有 Linux 是历史部署提案，媒体隔离验证有独立门槛。 [进程装配](../../server/src/index.ts#L94) · [部署选项](phase-09/d03-gate-01/deployment-options.md) · [目标环境记录](phase-09/p0-02d-l2-acceptance/01-target-environment-audit.md) · [Chrome 测试入口](../../scripts/lib/workflow-fixture-chrome.mjs#L10) | 无已验证的游戏 Runner、适用生产环境的隔离证据、独立预览域，以及本轮游戏闭环或容量实测。 |

11 月 20 日研发记录显示，Godot 和 Phaser 起步工程已完成本地 Web 构建及 Chrome 试玩，Cocos Creator 3.8.8 已构建微信小游戏包，平台工具和真机试玩待验。最新隔离回归记录为 670 通过、0 失败、7 跳过，类型检查、Lint 和构建通过。这些是已有验证记录，本轮仅查阅。 [研发状态](https://app.notion.com/p/415ac9046c558112a302ec7d4092c985)

## 2. 游戏引擎技术选型

| 方案 | 技术取舍 | 建议 |
| --- | --- | --- |
| Phaser | 工作区模板已固定 Phaser 3.90.0 和 Vite 6.4.5。引擎提供场景、输入、加载和物理等 2D 能力，现有模板走 Canvas renderer，静态 Web 产物适合首轮验证。 [模板依赖](../../server/game-engine-templates/phaser/package.json#L6) · [3.90 API](https://docs.phaser.io/api-documentation/3.90.0/api-documentation) | **Web 2D 试点首选。** 开工时核对 Vite 支持与安全补丁，锁定通过验证的版本及镜像。Phaser 4 单独比较模板迁移、包体、浏览器兼容和 Agent 修改成功率。 [Phaser 版本](https://phaser.io/download/) · [Vite 版本策略](https://vite.dev/releases) |
| PixiJS | 强项是 2D 渲染、精灵和资源加载。游戏规则、碰撞与运行状态需要额外设计。 [官方 FAQ](https://pixijs.com/faq) · [渲染器](https://pixijs.com/8.x/guides/components/renderers) | 大量精灵或自定义渲染成为需求时评估。 |
| Godot | 现有源码模板支持本地 Web 导出。托管构建需固定引擎和导出模板。Web 侧涉及 Wasm、WebGL 2，线程模式另有浏览器跨源隔离要求。 [仓库模板](../../server/game-engine-templates/godot/export_presets.cfg) · [Godot Web 导出](https://docs.godotengine.org/en/stable/tutorials/export/exporting_for_web.html) | 有视觉编辑、桌面交付或 3D 需求时，以单线程 GDScript Web 导出先做独立验证。 |
| HTML5 Canvas 2D | 原生 API 可实现零 npm 依赖的运行基线。输入、时间步、场景管理及碰撞需要自行维护。 [HTML Standard](https://html.spec.whatwg.org/multipage/canvas.html#the-2d-rendering-context) | 用于验证 Sandbox 与预览基本能力。 |
| WebGL | 适合自定义 GPU 渲染。着色器、纹理、上下文恢复和 headless 兼容提高维护成本。 [WebGL 2 规范](https://registry.khronos.org/webgl/specs/2.0.0/) | 隔离浏览器或目标设备实测出现渲染瓶颈时评估。 |
| Excalibur.js | 开源 TypeScript Web 2D 引擎，提供场景、碰撞和输入。当前仓库无对应模板。 [官方文档](https://excaliburjs.com/docs/) | Phaser 达不到同一验收标准时作为对照。 |
| Cocos Creator | 现有模板构建目标是微信小游戏，需匹配 Creator 编辑器、平台配置和微信开发者工具。 [本地 CLI](../../scripts/game-engine.mjs#L61) · [官方微信发布说明](https://docs.cocos.com/creator/3.8/manual/en/editor/publish/publish-wechatgame.html) | 保留起步工程路径。微信试玩和平台审核独立验证。 |

公共契约使用版本化的 `engineId`、`templateRevision`、`target` 和运行能力声明。场景、物理、资源加载及平台导出由引擎适配器负责。新增引擎需用同样的工程 revision、运行诊断和产物证据验收。

## 3. Sandbox 架构推荐

```mermaid
flowchart LR
    A[Game Agent 或项目入口] --> B[FORGE API 和项目授权]
    B --> C[PostgreSQL 工程 revision 与运行记录]
    B --> D[私有对象存储]
    C --> E[可信派发与产物收集]
    D --> E
    E --> F[一次性构建 Sandbox]
    F --> E
    E --> G[独立浏览器验证 Sandbox]
    G --> E
    E --> H[已验证的静态产物与测试证据]
    H --> I[项目预览与下载]
```

可信派发器按固定 revision 拉取文件和素材，通过供应商控制面送入构建 Sandbox，回收产物后校验路径、字节数、类型、文件清单和摘要。浏览器验证在新的 Sandbox 中加载同一份产物，浏览器内部隔离同时启用。由可信侧持久化结果并销毁实例。API 可以派发受限操作，生产 API 进程不得执行生成代码、构建脚本或游戏页面。

| 候选 | 采用条件 |
| --- | --- |
| 托管 microVM，首测 E2B | 每次构建或浏览器验证各用一次性实例。E2B 公布每 Sandbox 一台 Firecracker microVM，默认开启出站，端口访问也需显式收紧。先以合成数据验证网络、Chromium、硬限额、按 attempt 终止、回收与区域/保留条款。通过后才评估接入项目数据。 [隔离说明](https://e2b.dev/security) · [出站控制](https://docs.e2b.dev/network/internet-access) · [端口权限](https://docs.e2b.dev/network/public-url) |
| Cloud Run 执行方案 | Jobs 有短作业计费下限。专用于不受信任代码的 Cloud Run sandboxes 仍为 Preview。适合作业成本和隔离能力对照，需在独立云项目与最小身份下评估。 [代码隔离](https://docs.cloud.google.com/run/docs/code-execution) · [多租户指南](https://docs.cloud.google.com/run/docs/securing/multi-tenant) · [计费](https://cloud.google.com/run/pricing) |
| 自管 Firecracker / gVisor | 对驻留、容量或供应商约束有明确需求后再评估。Firecracker 需要 KVM、Jailer、独立网络和补丁运维。gVisor 需要在专用节点验证 Chromium 与工具链的兼容性。 [Firecracker 生产主机配置](https://github.com/firecracker-microvm/firecracker/blob/main/docs/prod-host-setup.md) · [gVisor 兼容性](https://gvisor.dev/docs/user_guide/compatibility/) |

现有 PostgreSQL 租约模型可作派发基础。Runner 仅认固定运行配置，保存供应商实例 ID 供清理。功能按项目启用。缩容或关闭时停止接单、撤销预览、确认终止存量实例，历史 revision 和证据仍可经授权读取。

## 4. 工程文件管理

- 一个 FORGE Project 可关联一个或多个游戏工程。首轮界面可只打开一个。`gameProjectId` 归属于 `projectId`，每次提交生成不可变 `revisionId`。revision 固定 parent、模板和引擎版本、入口、文件清单、依赖锁摘要、素材快照和来源 TaskRun。复用 `forge-game.json` 的模板身份和版本字段，明确区分仓库模板版本与用户 revision。
- PostgreSQL 管权限、当前 revision 指针、运行/产物记录和引用。私有对象存储放源码和产物字节，按项目隔离。首轮可用全量文件快照及逐文件 SHA-256。Sandbox 的工作目录随实例销毁，任何恢复都从已提交 revision 重建。内部存储细节不进 Agent 契约。
- 文件补丁按 `baseRevisionId` 提交，使用预期旧摘要验证替换或删除，多文件变更与指针一起提交。并发冲突返回当前 revision 和冲突路径。先写暂存对象，再校验并提交 PG 元数据与引用，失败或重复写由幂等收据和孤儿回收处理。回滚以旧内容创建新 revision，运行历史保留原引用。
- 首轮只允许归一化的项目内相对路径、受控扩展名、普通文件与明确可写目录。校验路径唯一性、大小写冲突、字节数、文件数、解包展开大小和配额。源码 ZIP 随附可编辑文件、锁文件、运行说明、来源清单和许可说明。Web ZIP 包含同一次通过验证的静态文件。下载由项目权限和新签名保护。

## 5. 游戏资产集成

1. Agent 先选项目内明确的 `{assetId, versionId, materialId}`，附用途与游戏逻辑路径。FORGE 按项目复合范围确认三者关系、当前读取和导出权限、素材状态及使用权。旧版只有在策略允许且字节仍可验证时可用。
2. 固定源素材 SHA-256、MIME、字节数和版本。首轮仅接可信 PNG fixture，核验实际解码和像素尺寸，并记录游戏路径，例如 `assets/relay-part.png`。后续图集、音频或压缩衍生物记录源摘要、转换版本和输出摘要，转换也在受限执行环境中完成。
3. 随 revision 提交素材引用，验证引用能阻止误删，直到相关历史或交付按保留规则释放。素材现行版本变化时，已提交 revision 继续读取原快照。源文件缺失、摘要不符或导出权不足时，在启动或交付前返回可操作的错误。
4. 可信层在构建前把素材字节投影为本地相对路径。项目下载、预览和游戏代码均不依赖 FORGE 登录态、临时签名 URL、对象存储键或公网素材地址。 [固定版本合同](phase-09/asset-integration.md) · [现有素材服务](../../server/src/modules/storage/service.ts#L140)

## 6. Agent 与 Runtime 调用契约

建议沿用现有版本化 Server Tool Registry 和项目级授权模式。注册窄业务工具，Agent 根据状态自行决定下一步。由可信上下文绑定 `projectId`、actor、`taskRunId`、`requestId`。用户入口使用相同应用端口。Workflow 如需接入，只记录 `workflowExecutionId`/`nodeRunId` 与结果引用，并沿用原审批策略。旧计划继续按原工具版本运行。 [工具扩展 ADR](phase-08.5/ADR-002-SERVER-AGENT-TOOL-EXTENSIONS.md)

| 拟议操作 | 关键参数 | 结果 |
| --- | --- | --- |
| `game.project.create` | `engineId`, `target`, `templateRevision` | `gameProjectId`, `revisionId` |
| `game.files.list` / `game.files.read` | `gameProjectId`, `revisionId`，可选路径及分页 | 文件清单或限长内容、摘要 |
| `game.revision.commit` | `gameProjectId`, `baseRevisionId`, 文件补丁、固定素材引用 | 新 revision 与变更清单，或冲突路径 |
| `game.run.start` | `revisionId`, 注册的 `profile`（`build` / `verify`），验证时提供同 revision 的 `buildArtifactId` 与 `suiteId` | `runtimeRunId`，异步排队 |
| `game.run.get` / `game.run.cancel` | `runtimeRunId`，查询可用事件游标 | 阶段、运行状态、用量、安全诊断、产物或停止状态 |
| `game.preview.open` | `buildArtifactId` | 预览会话 ID 与过期时间，短时访问凭据由用户入口另行获取 |
| `game.export.create` | `revisionId`, 已验证的 `buildArtifactId`, `formats` | 交付记录和文件摘要，下载由用户入口单独授权 |

- 写操作携带幂等键。同项目和操作下相同 actor 与参数重放返回同一结果，复用键且改变参数时冲突。读取、修改、运行与导出使用独立项目权限，同时校验所属工程。派发和发布前重查权限。工具返回限长 JSON，命令、运行参数、URL 和挂载由服务端注册配置决定。 [授权策略](../../server/src/modules/authorization/policy.ts#L25)
- Game Run 是父 TaskRun 的执行证据。Workflow 状态、业务 Task 状态与 Runner 状态各自持久化，运行记录通过 ID 关联。每个运行冻结 revision、镜像、资产和测试套件摘要。运行状态为 `queued → running → succeeded / failed / timed_out / cancelled / infrastructure_error`，取消先持久化停止意图，再确认销毁后落终态。
- Worker 用租约、心跳与 fencing token 锁定 attempt 的发布权。工具事务只写快照和队列，供应商调用在事务外执行。未知实例先回查、回收，再按预算重试。基础设施故障可对同 revision 有界重试并保留 attempt，源码修复则提交新 revision 后开新 Run。停止和迟到的产物提交并发时，以事务校验后的状态为准。已取消或超时的 attempt 无发布权。
- 诊断返回 `code`, `phase`, `retryable`, `path?`, `line?`, `safeMessage`, `requestId`。首轮区分 `REVISION_CONFLICT`、`ASSET_LOAD_FAILED`、`BUILD_FAILED`、`GAME_RUNTIME_ERROR`、`TEST_FAILED`、`RESOURCE_LIMIT`、`TIMEOUT` 与 `SANDBOX_UNAVAILABLE`。测试与游戏输出按不可信文本处理，Agent 只能经注册工具处理后续变更。

## 7. 游戏预览

首轮采用已验证构建的静态预览。构建与验证完成后可销毁两台 Sandbox，用户仍可在项目「游戏工程」中打开该 revision。界面显示当前预览版本、运行进度、测试结果和可操作错误。用户可重新签发过期预览、回到上一个通过验证的版本、关闭预览并取回键盘焦点。更新采用新 revision 重新构建，现有预览继续绑定原产物摘要。

- 预览网关部署于与主站不同的可注册域，不共享主站 Cookie，也不直出 Sandbox 端口。主站签发短时、可撤销、单项目单产物的预览会话。网关对入口和每个静态资源检查会话和产物清单，入口启用短时会话路径，禁止跳转到其他工程。在关联权限被撤销时停止签发并作废会话。下载使用独立签发流程和 `attachment`。
- 主站使用 `iframe sandbox="allow-scripts"`，网关配置响应级 CSP、`frame-ancestors`、Permissions Policy、`no-referrer`、`no-store` 和 `nosniff`。只允许寻址当前产物的脚本、样式和素材。验证 opaque origin 下 ES module、`fetch` 与素材加载的兼容策略，静态预览入口按需允许受会话约束的匿名 CORS，主站 API 不接收该来源的凭据或宽泛 CORS。父页只接收指定 frame 的限长遥测（匹配 `event.source`、会话 nonce 和 schema），消息只作状态提示。 [iframe 标准](https://html.spec.whatwg.org/multipage/iframe-embed-object.html) · [CSP 标准](https://www.w3.org/TR/CSP3/)
- iframe 可导航自身，用户设备端无法通过 iframe 保证完整出站封锁和 CPU 硬配额。首轮 iframe 仅对受控合成 fixture 开放。涉及私有项目数据、任意生成页面或强出站约束时，先提供隔离浏览器的截图/测试报告，有交互需求再验证远程试玩。远程会话单独授权和计费，可信中继仅传输入与画面，浏览器进程留在隔离环境。 [HTML 导航与隔离规则](https://html.spec.whatwg.org/multipage/browsers.html#sandboxing)

## 8. 自动化测试方案

| 层级 | 验证与证据 |
| --- | --- |
| 契约与持久化 | 验证项目与子资源作用域、角色权限、幂等、revision 冲突、固定素材、撤权、恢复和回收。记录关联 ID、事件顺序与数据库结果。 |
| 构建与运行 | 检查模板锁文件/镜像摘要、可重建性、入口、静态文件完整性和预算。用固定版本的无历史 Chromium 打开实际产物，检查首帧、素材响应字节和解码、运行异常、缺失资源和超时。保存安全诊断、构建摘要和截图。 |
| 玩法 | 可用固定步长/种子验证纯逻辑。端到端通过浏览器真实键盘和触控设备模拟操作，断言 HUD、出口状态、胜利和重开。可信测试脚本和套件摘要由维护者控制，独立读取浏览器与资源证据，游戏 `ready` 消息只算辅助信号。 |
| 性能 | 记录排队、冷启动、首帧、峰值内存、耗时和字节数。在固定 Chromium/视口、并发 1 的环境，以真实时钟测首帧和可见帧间隔。暂设首帧 ≤ 5 秒、跑动 10 秒期间帧间隔 p95 ≤ 34 毫秒为试点告警线。先跑出可信模板的对照与样本量，再确认验收阈值。 |
| 隔离与恢复 | 在隔离测试租户，以无害 fixture 确认跨项目访问和未授权网络连接均被拒绝，CPU、内存、进程、磁盘和时长预算按预期触发。确认 Worker 中断、重复领取、取消和供应商超时后，无剩余实例、后台子进程或重复发布。 |

浏览器驱动可先复用仓库已有 Chrome/CDP 的测试操作和捕获方式。驱动位于可信侧，调试端口保持私有，Chromium 在独立环境保留浏览器 Sandbox 并以非 root 运行。确有维护收益时另行评估 Playwright。技术门槛通过后，专业评测评估玩法深度、平衡、性能和可访问性，人工试玩评估手感、可读性和需求满意度。三类结论分别记录。 [现有 Chrome 驱动](../../scripts/lib/workflow-fixture-chrome.mjs) · [Playwright 浏览器隔离说明](https://playwright.dev/docs/docker)

## 9. 安全及资源隔离

| 边界 | 初始策略与放行证据 |
| --- | --- |
| 文件系统、进程、租户 | 每 attempt 单独 VM、用户、目录与进程树。以固定镜像启动，并限制可写工作目录。禁止宿主目录、容器管理 socket、共享可写缓存或跨项目复用。构建和验证各自销毁，输入和结果走可信层受限通道。 |
| 网络与凭据 | 默认拒绝入站和出站。分别验证公网、私网、云元数据和 DNS 不可达，包含目标环境的 IPv4/IPv6 条件。只允许可信控制面送文件和收产物，浏览器只访问隔离环境内提供该产物的服务。Guest 无 PG、存储、模型、平台会话或供应商控制面凭据。 |
| 依赖与代码 | 维护者在可信制镜阶段解析允许的 registry 与锁文件，固定 Node、浏览器、构建器和镜像摘要并审计依赖/许可。运行时离线，只读依赖。模板的 package、锁文件、构建配置和测试执行器归维护者管理。用受信任入口执行固定构建，拒绝任意命令、插件和生命周期脚本。`npm ci --ignore-scripts` 只覆盖安装脚本，显式构建命令仍可执行代码，必须留在 Sandbox。 [npm ci](https://docs.npmjs.com/cli/npm-ci/) |
| 初始资源上限 | 构建或验证实例各分配 2 vCPU、4 GiB、无 GPU。可写 workspace 512 MiB、PID 256（含子进程）、输入 50 MiB、静态输出 25 MiB、日志 256 KiB、源码文件最多 1,000。构建 120 秒，验证 60 秒，另留最多 30 秒回收预算。供应商强制 TTL 与外部 watchdog 双重约束，按项目 1、组织 2、全局 4 个并行实例，定额排队。以上是待验证的配置目标。 |
| 终止与回收 | 取消、超时和失联由可信控制面终止整个实例。持久化待回收记录，按供应商 ID 对账。未确认销毁的实例仍占并发配额。确认资源回收且新 attempt 获得发布权后才可重试。验收用平台读回和独立观测确认限额生效。 |
| 日志与留存 | stdout/stderr、浏览器事件和截图按项目权限读取，裁剪并清除会话、签名、敏感正文和宿主路径。用户可见诊断限安全字段，原始内容如需短时排障须单独授权。源码/交付物按项目保留，提议临时 staging 和失败产物 24 小时、运行诊断 30 天，清理前检查引用。留存、驻留和删除条件确认后方可接入真实数据。 |

## 10. 首个可运行游戏闭环验收

沿用原创《零件回收站》收集关卡。示例用户要求在现有三个零件上增加第四个，第四枚使用项目内固定版本的 PNG。玩家用方向键、WASD 或触控移动，集齐四个才可从出口完成，重开清零。 [起步关卡源码](../../server/game-engine-templates/phaser/src/main.js#L86)

| 步骤 | 通过条件 |
| --- | --- |
| 创建与修改 | Agent 依用户要求建立游戏工程，提交 R1。该 revision 新增第四个零件并绑定合法 `AssetVersion`。验收 fixture 让浏览器素材加载器请求错误的相对路径，确保能复现运行阶段的诊断。记录变更与素材摘要。 |
| 复现运行失败 | R1 构建成功。独立浏览器实际加载失败，可信测试报告 `ASSET_LOAD_FAILED`、逻辑路径、revision、attempt 和请求证据。R1 无可签发的用户预览或交付记录。 |
| 诊断并迭代 | Agent 读取诊断，修正代码并提交 R2。新 Run 使用 R2 全量快照，复用原固定素材，保存 R1 失败记录。验收由 Agent 实际调用工具完成，人工可检查证据链。 |
| 验证 R2 | 首帧可见，第四枚纹理字节和解码正确。先到出口不胜，零件计数逐步到 `4/4`，已拾取零件无法重复计分，之后进入出口胜利，重开恢复 `0/4`。验证方向键、WASD、触控、失焦停止与恢复，浏览器无未捕获异常或关键资源加载失败。 |
| 试玩与交付 | 打开有效的 R2 预览，刷新仍指向相同构建。撤权和过期会话不可再访问。导出源码 ZIP 和 Web ZIP，在预置相同依赖的干净隔离环境离线重建源码，另用 HTTP 服务试玩静态包。核对文件摘要、固定资产和许可证，验证交付无内嵌密钥或私有地址。 |

验收记录以同一父 TaskRun 关联 R1、R2、输入快照、构建摘要、浏览器报告和两个 ZIP。人工在桌面与窄屏确认控制可达、状态可读、手感可接受，再签署交付结论。

## 11. 部署成本与资源需求

估算日期为 2026-11-20。假设每次迭代含一次构建和一次独立验证，每段实际计费时间 45 秒（含分配及销毁），每段使用 2 vCPU 和 4 GiB。每月 1,000 / 10,000 次迭代对应 2,000 / 20,000 个实例，合计 25 / 250 实例小时、50 / 500 vCPU 小时、100 / 1,000 GiB 小时。实际账单需乘上失败重跑系数，并计入冷启动、清理和供应商计费下限。

| 形态 | 月成本参考（USD，税前） |
| --- | --- |
| E2B | 按计算器使用的估算单价 `$0.000014/vCPU·秒` 和 `$0.0000045/GiB·秒`，用量约 `$4.14 / $41.40`。如所需模板、资源或条款要求 Pro，再加 `$150/月`。Hobby `$100` 为一次性额度，10 个并发，实际账号可用的尺寸和计费需核对。 [价格计算器](https://e2b.dev/pricing) · [套餐及资源限制](https://docs.e2b.dev/billing) |
| Cloud Run Jobs 成本对照 | 按 Iowa 公价 `$0.000018/vCPU·秒`、`$0.000002/GiB·秒`，每段最少计 60 秒，两段合计 120 秒。折扣、免费额及网络费前约 `$5.28 / $52.80`。该数字估算 Jobs 计算，专用 Sandbox 配置及费用另核。 [区域单价与计费](https://cloud.google.com/run/pricing) |
| 自管执行节点 | 四个并行实例的来宾资源合计 8 vCPU、16 GiB，宿主还需为 OS、镜像、缓存和监控留余量。公开硬件参照为 Hetzner AX42，8 物理核、64 GB、SSD。Falkenstein/Helsinki 的 AX42-1 单机 `$117.10/月` 加 `$59` 设置费，IPv4、冗余、备份和值班另计。KVM、实际并行和区域适用性需验证。 [硬件规格](https://www.hetzner.com/dedicated-rootserver/ax42/) · [区域定价](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/) |
| 对象存储与预览 | 每迭代保留约 10 MB，一个月按 10 / 100 GB-month 估算。以 R2 Standard 公开价为参照，纯存储约 `$0.15 / $1.50`，再加写入 `$4.50/百万`、读取 `$0.36/百万`。每次试玩约 20 个静态资源、每份产物试玩 3 次，则有约 6 万 / 60 万次读取。请求、网关/CDN、域名、跨区传输、日志、备份独立计量。 [R2 价格](https://developers.cloudflare.com/r2/pricing/) |

现有 FORGE API、数据库、对象存储的基础费用以及 Agent/图像模型调用单列。静态试玩期间无需持续计费游戏实例。远程试玩如采用按会话运行，其会话时长和画面带宽另算。试点按每次成功交付统计总 attempt、计费秒数、产物字节和使用量，结合目标地区、数据条款和恢复目标评审扩容。项目预算与全局并发上限共同限制重复失败的费用。

## 12. 分阶段实施计划

| 阶段 | 工作与退出条件 |
| --- | --- |
| 0 · 首轮方案 | 提交当前技术审计与取舍，确认 Phaser 试点、Sandbox 评估范围、数据范围和预算。 |
| 1 · 隔离可行性 | 批准后只使用合成数据，验证一次性环境的离线构建、Chromium、安全上限、终止与清理。确认目标区域、供应商权限模型与账单。输出可复核的安全和性能记录，再决定是否接入应用。 |
| 2 · 最小工程闭环 | 接入项目级不可变文件 revision、固定素材、游戏工具、构建和测试作业、静态预览与 ZIP。跑通《零件回收站》R1 → R2，覆盖项目隔离、并发冲突、恢复、旧入口回归和人工试玩。 |
| 3 · 受控试点 | 在批准环境验证密钥管理、撤权、告警、数据清理、数据库和对象存储联合恢复、功能停用和预算。将新能力限于受邀项目，凭真实使用量评审是否扩大。 |
| 4 · 扩展 | 有明确需求时再验证 Workflow 节点、第二引擎、远程互动、微信导出或 3D。每项复用工程与运行契约，分别通过目标平台、资源和安全验收。 |

**待确认**的是 Phaser Web 2D 作为首个切片，E2B 作为合成数据隔离验证的首选候选，以及《零件回收站》作为共同验收案例。真实项目数据、对外预览和部署调整由对应阶段的验证结果决定。

本轮只做代码与文档审计、公开资料核对和方案编辑。构建、测试和生产验证列入实施门槛。
