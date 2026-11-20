# FORGE AI｜Workflow 阶段 D1 开发与验收报告

2026-11-20 · 分支 `codex/workflow-detail-and-resolution` · HEAD `6975196`

**D1 代码已实现，Text 闭环和 Linux 隔离媒体链路已通过验证。Image 正式目标环境验收仍未完成。** Docker Desktop 的独立 Linux 环境运行了真实 cgroup v2、PostgreSQL、私有 RustFS 和 Promotion Worker。生成使用合成图片和桩 Provider，验收结论仅覆盖该环境。当前阶段等待产品确认。

## D1-01 · 放置和 Output 实例

**已实现，定向 PostgreSQL 测试通过。** 现有放置事务现在同时写入 Canvas Binding 和托管 Output 实例。Workflow 库拖放及按需放置共用该路径，画布表单保存、直接新增 Output 和手动绑定也使用同一初始化逻辑。既有登记和创建分支沿用该逻辑与现有 Scheduler。

- 独立放置建立独立实例，继承 Text / Image 类型、模型和分辨率等生成配置。新实例无当前结果、无历史、未锁定，首次成功后按原规则锁定。
- 同画布重复放置使用独立 Definition 副本。同项目另一张画布可以基于相同 Definition revision 放置。移出时既有 034 逻辑退役原实例，重新放置生成新实例。已有实例、选择、历史 Run 和 Slot 保持原归属。
- 相同放置请求返回原幂等回执。回执写入前发生失败，绑定、实例和复制 Definition 随事务回滚。浏览器未收到确定响应时提供“重试放置”，保留原请求体与 key。会话内按账号、项目、画布保存未确认请求，刷新后仍可提交原请求。
- 测试覆盖带放置坐标、同画布重复、同项目独立画布、目录副本、手动绑定、移出与重放、相同 key 重放、不同请求体冲突、故障后同 key 重试、过期 revision、跨项目拒绝。独立画布由 fixture 提供，现有项目入口仍打开主画布。Text 与 Image 新实例均在适用 fixture 成功首次执行。
- 已有孤立绑定未做批量处理。隔离环境验证了新写入和移出重放。旧回执维持历史语义，实际存量未查询。若发现孤立绑定，可通过现有当前版本画布保存或移出重放路径恢复，仍走授权、revision 和实例创建约束。

[放置与初始化](../../../server/src/modules/workflow-runtime/canvas-authoring.ts) · [HTTP 放置和手动绑定](../../../server/src/api/business-router.ts) · [浏览器放置恢复](../../../src/server-mode/ServerModeWorkspace.tsx) · [定向测试](../../../scripts/workflow-canvas-output-b.test.mjs)

## D1-02 · 托管 Image 编辑

**已实现，单测、Chrome 和 Linux 隔离保存验证通过。** 表单打开已绑定托管节点时，核对画布 Output 实例、节点、当前 revision、结果端口和生成类型。分辨率优先使用当前支持 Size 的托管 manifest，或同一绑定谱系、同 Schema、同端口的兼容托管版本。若模型能力或兼容 manifest 缺失，控件说明原因。普通 Image 分辨率仍走普通 manifest。

- 已锁定的生成类型以只读状态显示。首次成功前，用户仍可从画布 Output 卡通过原有命令切换类型。分辨率走现有显式保存和 Canvas / Definition revision 校验。
- Chrome 通过键盘打开编辑器，修改托管 Image 为 2K，保存到画布，重新打开后读到 2K 与原托管签名，旧 Definition 版本可读。另验证已生成 Text 的类型锁定。
- Linux 阶段 B 在已成功生成的 Image 上保存新的分辨率 revision，确认原历史 Run、Slot 和选择仍可读，复制出的新 Image 可首次生成。测试输出为合成图片。普通 Text 回归单独执行。

[表单](../../../src/server-mode/WorkflowDefinitionEditor.tsx) · [Manifest 选择](../../../src/server-mode/workflow-editor-manifests.ts) · [分辨率测试](../../../scripts/workflow-editor-manifests.test.mjs) · [Chrome 流程](../../../scripts/workflow-canvas-output-c-browser.test.mjs)

## D1-03 · 固定 AssetVersion

**已实现，D02 PostgreSQL 测试通过。** 同项目复制和重复放置保留当前 Image Input 与 Text 模式备用图的原 `assetId/versionId`。在现有写事务内校验 `asset.read` 权限、项目归属和 asset 与 version 配对。测试将资产 head 推到 V2 后复制流程，副本仍读取 V1，原引用和资产版本数量不变。错配版本、跨项目引用和无权限请求被拒绝。旧写回目标和外部画布来源仍使用既有保护。

[复制配置](../../../server/src/modules/workflow-runtime/management.ts) · [授权与复制](../../../server/src/api/business-router.ts) · [D02 测试](../../../scripts/d02-management.test.mjs)

## D1-04 · Definition 版本隔离

**已测试并通过。** 只有显式保存产生新 revision。管理中心修改 head 后，既有画布仍绑定原 revision。画布显式保存限于当前目标画布，其他绑定不随之升级。显式升级继续走原校验。旧 Run 始终读取冻结快照，归档停止新 Run，并保留历史记录。D02、C02-01/C02-03 和阶段 B/C 覆盖上述边界。

[D02 管理测试](../../../scripts/d02-management.test.mjs) · [受控版本写入](../../../scripts/p09-c02-01-write.test.mjs) · [固定绑定执行](../../../scripts/p09-c02-03-server.test.mjs)

## D1-05 · 迁移 034 与 Worker

**034 已测试通过。** 阶段 B/C 在空库应用现有 034。另用隔离升级探查先通过 HEAD 的 033 运行时创建普通 Text Definition、画布绑定、成功 Run、快照和已提交 Slot，再并发重复应用当前迁移。数据库只记录一次 034，旧记录逐项相同，原 Definition 继续执行，两个新表无回填。阶段 B 注入实例插入失败，验证整笔放置回滚；同时检查当前结果外键、实例独立、历史不可变与过期写入拒绝。034 文件按进入 D1 时的内容保留。

| 消费者或组件 | 兼容性结论 |
| --- | --- |
| API 进程内轮询器、`--api-only` | `createForgeServer` 启用 Worker 时用同一次 `createD2TextRuntime` 装配 API 和 Scheduler。`--api-only` 只控制静态页面回退。当前装配经 C Chrome、W01–W03、D3 与 P0-03A 的适用 fixture 验证。 |
| 独立 Workflow Worker | B05-R1 / R2 与 C02-03 的独立进程通过 HTTP、PostgreSQL、竞争领取、租约恢复测试。独立进程使用正式 Scheduler 与 fixture registry，线上独立消费者清单及实际部署版本未验证。 |
| Scheduler / Worker Registry | 阶段 B 当前 registry 执行托管节点，验证固定快照、取消、幂等和发布后恢复。故意用旧 registry 在相同 Scheduler 领取新作业时，Run 失败，零 Provider 派发。队列领取没有版本路由。 |
| Provider Adapter | Text 和 Image 继续复用现有 Adapter。P0-03A 验证 TokenBox Image 路由及请求字段，网络被 fixture 替换。未调用真实付费模型。 |
| Promotion Worker | Linux 独立进程用正式 systemd unit、验证 socket 和解码 Worker，执行通过。生产主机的 unit、socket、凭据和版本未验证。 |

**启用门槛。** 后续开放新版 Output 命令前，须核对 034、项目 capability、所有主动消费队列的 API 进程和独立 Worker 的构建与 registry，确认旧消费者已停止领取或已完成升级。单靠 Worker 能成功领取作业无法证明可执行。当前未做生产配置或部署变更。

[迁移 034](../../../server/src/persistence/migrations/034_workflow_canvas_outputs.sql) · [迁移执行器](../../../server/src/persistence/postgres.ts) · [Server 装配](../../../server/src/index.ts) · [Scheduler](../../../server/src/modules/workflow-runtime/scheduler.ts) · [Executor Registry](../../../server/src/modules/workflow-runtime/executor.ts)

## Linux Image 验证

**隔离 Linux 已通过，正式目标环境仍阻断。** 使用 Docker Desktop Linux `6.12.76-linuxkit`、独立内部网络、真实 cgroup2fs 委派的 memory/pids 控制器。容器未使用生产数据、正式 S3 或真实 Provider 凭据。

| 项目 | 状态与证据 |
| --- | --- |
| Linux 解码隔离和配额 | 已测试并通过。真实 cgroup v2，独立绝对路径及 memory/pids 配额。阶段 B 媒体测试以 `FORGE_OUTPUT_PHASE_B_REQUIRE_MEDIA=true` 运行，禁止以 skip 满足验收。 |
| 图片上传读取、定版引用 | 已测试并通过。阶段 C Chrome 覆盖上传、替换、选择已有图片及固定版本预览。Linux 阶段 B 校验定版图片读取、资产 head 变化与派发时冻结素材。 |
| Image 派发、解码、历史、首次锁定 | 已测试并通过。Linux 阶段 B 使用桩 Provider，实际写入图片 Slot 和 Output 历史，验证旧版本的图片基准、分支失败后恢复、锁定后保存分辨率及副本首次生成。P0-03A 另覆盖标准 API 进程内轮询和 TokenBox 请求封装。 |
| 私有对象存储、Promotion、AssetVersion | 已测试并通过。Linux 正式 Promotion 验证用 systemd Worker、私有 RustFS、合成 Slot、socket 和回读接口。成功、重复请求、故障隔离和 OOM 验收使用既有 fixture。P0-03A 另经过业务链路和 AssetVersion 回读，其 Promotion socket 是 fixture peer。 |
| 旧媒体落图兼容 | 已测试并通过。Linux 阶段 B 执行旧 `output.canvas@1`，读取正式写回回执并保持原绑定语义。 |
| 正式目标 Linux / Provider / S3 | 未验证。正式环境入口和验收配置未提供，也未获授权调用付费 Provider。真实项目 capability、私有桶可达性、真实 Provider image 请求/返回、配额与独立 Promotion Worker 的目标环境整体验收仍阻断。 |

[阶段 B 媒体用例](../../../scripts/workflow-canvas-output-b.test.mjs) · [P0-03A](../../../scripts/p003a-image-generation.test.mjs) · [正式 Promotion Worker fixture](../../../scripts/p09-oom-acceptance/formal/promotion.mjs) · [媒体隔离配置](../../../server/src/modules/workflow-runtime/media-isolation.ts)

## 自动化测试

通过数按测试运行器统计，含父测试和子测试。复测与各组有重叠，分组数字不累加为总数。全部使用隔离数据。

| 测试 | 通过 | 失败 | 跳过 | 说明 |
| --- | ---: | ---: | ---: | --- |
| Typecheck、Lint、Production Build | 3 | 0 | 0 | `npm run typecheck`、`npm run lint`、`npm run build`。构建产物写入临时副本。 |
| D1 / 合同 / 绑定 / 调度定向组 | 286 | 0 | 0 | 含 D02、manifest/输入草稿、B01–B04、C01、C02-01/02/03。D1 重点路径另复跑 43 项，全部通过。 |
| 独立 Worker 与 Server 装配 | 48 | 0 | 0 | B05-R1、R2、D3 Normal Server、D1 旧读兼容。 |
| 034 旧库升级探查 | 1 | 0 | 0 | 033 有旧数据，034 并发应用一次，旧 Run/Slot 可读且原流程可再次运行。 |
| 阶段 B · Mac | 7 | 0 | 3 | 仅跳过依赖 Linux cgroup v2 的媒体用例。 |
| 阶段 B · Linux | 10 | 0 | 0 | 上述三项全部执行并通过。包含 D1 的放置、绑定、Image 复制及锁定后编辑。 |
| Linux P0-03A | 2 | 0 | 0 | 普通 Image 业务链路，桩 Provider 和测试 Promotion peer。 |
| Linux 正式 Promotion Worker | 11 | 0 | 0 | 实际 systemd Worker 与私有 S3。启动探查首次缺少父进程 S3 配置，在媒体门禁被拒。补齐隔离 S3 配置后通过。 |
| 阶段 C · Chrome | 3 | 0 | 0 | 托管 Image 2K 保存并重开、锁定状态、阶段 C 与 390px 结果恢复。 |
| 放置恢复 · Chrome 定向探查 | 1 | 0 | 0 | 按需放置的成功响应被丢弃，刷新后使用原 key/body 重试，revision 与实例数不变。随后经 DOM 拖放创建独立实例。 |
| W01 | 5 | 0 | 0 | 包含 1440px 与 390px 的普通画布 Text。 |
| W02 | 4 | 0 | 0 | 包含私有草稿、隔离 RustFS 上传、桌面与 390px。 |
| W03 · 首次 | 1 | 2 | 0 | 服务端固定 Text 资产通过。Chrome 在 1440px 的 `Material preview closed` 超时，失败数含该子测试和父测试。 |
| W03 · 独立复跑 | 3 | 0 | 0 | 新隔离库、串行运行。1440px 和 390px 均关闭预览，返回画布并恢复固定版本。 |

Chrome 通过现有界面验证。定向放置探查和升级探查复用现有 fixture，仅在临时副本中运行。

## 实际修改文件与工作区核对

| 位置 | D1 修改 |
| --- | --- |
| `server/src/api/business-router.ts` | 复制与放置授权、手动绑定同事务初始化。 |
| `server/src/modules/workflow-runtime/canvas-authoring.ts` | 放置与手动绑定共用托管实例初始化。 |
| `server/src/modules/workflow-runtime/canvas-output-authoring.ts` | 既有登记和分支复用写入后的实例。 |
| `server/src/modules/workflow-runtime/canvas-output-repository.ts`、`server/src/modules/workflow-runtime/api.ts` | 复用项目正式托管 Output 的作用域校验，执行 API 仅调整引用位置。 |
| `server/src/modules/workflow-runtime/management.ts` | 复制配置、固定版本提取。 |
| `src/server-mode/ServerModeWorkspace.tsx`、`src/server-mode/useProjectWorkflowNodes.ts` | 托管按需放置、响应恢复、固定图副本入口、直接新增 Output 原子写入。 |
| `src/server-mode/WorkflowManagement.tsx` | 未放置的托管流程引导到项目画布运行。 |
| `src/server-mode/WorkflowDefinitionEditor.tsx`、`src/server-mode/workflow-editor-manifests.ts` | 编辑校验、选择兼容托管 manifest、现有类型锁反馈。 |
| `scripts/d02-management.test.mjs`、`scripts/workflow-input-draft.test.mjs` | 固定资产版本复制与授权回归。 |
| `scripts/workflow-canvas-output-b.test.mjs`、`scripts/workflow-canvas-output-c-browser.test.mjs`、`scripts/workflow-editor-manifests.test.mjs` | 放置、回滚、Image 配置、版本隔离和浏览器回归。 |
| `docs/architecture/phase-09/workflow-stage-d1-acceptance.md` | 本验收报告。 |

开工时有 84 个跟踪文件带修改、91 个未跟踪文件，暂存区为空。D1 在原文件上局部增量修改。期间工作区出现其他并行改动，本轮未编辑或回退那些文件。HEAD 与暂存区保持原状，`git diff --check` 通过。034 和 D2 的输入变更提示实现逐字节与开工快照一致。本轮未提交、创建 PR、合并或部署。

## 未解决问题与 D2 判定

- **Image 正式目标环境验收仍阻断。** 本轮完成可执行的 Linux 隔离验证。实际目标主机、正式 Worker 版本组合、项目 Image capability、私有 S3、付费 Provider 和 Promotion Worker 仍需目标环境证据。
- **W03 预览关闭时序仍是已知问题。** 阶段 D 审查曾在 390px 复现，本轮首次发生在 1440px，独立复跑两个宽度都通过。本轮范围保留该结果，不将复跑通过记作缺陷修复。见 [W03 的预览关闭断言](../../../scripts/w03-output-promotion.test.mjs)。
- **历史孤立实例的实际数量未验证。** 新放置与当前版本重新保存有正式初始化路径。保留原回执、历史及数据库，按实际影响决定是否需要补登记。

**Text 可交产品验收，D1 实现可交审查。** 按本轮将 Image 纳入基础闭环的要求，完整进入 D2 的条件尚未满足。等待产品确认，本轮到此停止。
