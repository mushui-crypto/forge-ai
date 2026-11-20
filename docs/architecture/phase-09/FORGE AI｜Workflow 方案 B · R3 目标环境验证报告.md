# FORGE AI｜Workflow 方案 B · R3 目标环境验证报告

2026-11-20，北京时间。

**R3 结论：Blocked。暂不具备进入 R4 的条件。** 已确认实际 FORGE AI 云端入口及普通 Workflow API 可读。抽查的一项真实项目未发布新版托管 Output Manifest，授权可读画布的托管 Output 接口返回 `NOT_FOUND`。目标消费者清单、迁移 034 和私有存储/Promotion 部署证据待补。上述观察对应当前已部署版本，候选代码的 R1/R2 隔离结果继续有效。

## 1. 基线与工作区保护

- 分支 `codex/workflow-detail-and-resolution`，HEAD `69751969bdfabb736316aef798ba32102e3fdcc5`。开工有 132 个跟踪文件带修改、100 个实际未跟踪文件、0 个暂存文件。Git 共记录 14 个 worktree，11 个标记为 prunable。`origin/main` 的本机跟踪引用为 `877218c168e158ca258e28d721996003f92fc91b`。Git SHA 用于候选溯源，部署构建标识另取证。
- 全阶段验收已说明旧领取器可误领新版任务、034 及 Linux 媒体获隔离验证。R1 在统一新版隔离消费者下完成恢复验收，并修正 Promotion 超时取证。R2 已完成浏览器验证，补入用户关于 Finder PNG、JPEG、WebP 的原话与人工证据来源。 [全阶段验收](FORGE%20AI｜Workflow%20方案%20B%20全阶段最终验收报告.md) · [R1 报告](FORGE%20AI｜Workflow%20方案%20B%20·%20R1%20阻断项修复报告.md) · [R2 报告](FORGE%20AI｜Workflow%20方案%20B%20·%20R2%20浏览器专项验收报告.md)
- 仓库部署文档将本地 Compose 和历史 Linux 夹具列为验证手段，单台私有 Linux 是建议拓扑。以实际域名返回和已核验的部署记录确定现状。 [架构基线](../README.md) · [部署选项](d03-gate-01/deployment-options.md) · [既有目标审计](p0-02d-l2-acceptance/01-target-environment-audit.md) · [部署核对清单](p0-02d-l2-acceptance/08-production-deployment-checklist.md)

## 2. 目标环境清单

| 环境 / 组件 | 状态 | 本轮证据与范围 |
| --- | --- | --- |
| 实际部署 · Web 与 API | 通过 | HTTPS 根路径返回 200，页面为 `FORGE AI`，入口资产 `index-C_K454G-.js`。公开 `GET /api/v1/health` 返回 200、`status: ok`。`GET /api/v1/system/info` 返回 200、`FORGE AI API`、`apiVersion: v1`。报文有 Cloudflare 与 Caddy 代理标识。摘要均为当前外部观察。 |
| 实际部署 · 应用发布源 | 未验证 | `apiVersion: v1` 是协议版本。入口资产用于识别公开前端响应，无法映射 API/Worker 的部署 SHA、镜像 digest、运行身份或所有副本。 |
| 实际部署 · Workflow Worker 与队列 | 未验证 | 未取得实际 API 内轮询器、独立 Worker、Cron 或编排任务清单及数据库绑定。已确认普通 Workflow API 可读，内部消费面需运维证据。 |
| 实际部署 · PostgreSQL | 未验证 | 已登录会话可读项目及画布。目标 PostgreSQL 主机、实际版本、库角色、schema/迁移和读写实例映射未取得授权取证入口。 |
| 实际部署 · RustFS/S3 与 Linux 运维 | 未验证 | 实际私有桶、存储厂商、Linux、Docker/systemd、cgroup v2 和自动重启策略待现场快照。 |
| 本地开发 · macOS Docker Desktop | 不适用 | 当前 Docker context 为本机 `desktop-linux`，可见开发/测试 PostgreSQL 与本地 RustFS。先前 Vite `5173` 在取证时无监听。上述端点属于开发范围。 |
| R2 隔离候选 · 回环 `5412` | 不适用 | 用户 Finder 验收用的候选预览。取证时 `5412` 无监听，专用 PostgreSQL 17-alpine 与 RustFS 容器仍在运行。留存现状供后续处理。 |
| R1 / 历史 Vultr 与 LinuxKit 媒体证据 | 不适用 | R1 资格夹具与历史 Mac/Vultr 记录可用于对照后续配置。现有资料不能将其 Worker、库或桶绑定到当前云端域名。 |

本轮使用公开接口和现有浏览器会话的 GET 请求，取得一项授权项目及其一张现有画布的能力摘要，报告省略组织、项目、画布、凭据和模型账户标识。认证实现会在普通请求中更新会话活跃时间，应用也可能记录常规访问/拒绝审计。发现这类附带写入后停止认证取样。本轮未直接执行数据库写入、发起任务或变更服务。 [目标主页](https://forge.stellaxtrade.com/) · [公开健康接口](https://forge.stellaxtrade.com/api/v1/health) · [公开系统信息](https://forge.stellaxtrade.com/api/v1/system/info) · [认证会话维护](../../../server/src/modules/identity/service.ts#L93) · [业务路由审计](../../../server/src/api/business-router.ts#L1340)

## 3. Worker 版本、能力和队列

| 核对项 | 状态 | 证据 / 影响 |
| --- | --- | --- |
| 当前 API 提供普通 Workflow 能力 | 通过 | 已认证 `GET /api/v1/projects/{project}/workflows/execution-capabilities` 返回 `mode=runtime`、`canExecute=true`。只覆盖该账号/项目的接口能力。 |
| 新版托管 Output Registry 与读接口 | 不通过 | 同项目 `node-manifests` 返回 22 项，Text、Image、Vision 模型目录各 1 项，`-canvas-output-v1` 的托管 Manifest 为 0。该项目一张授权可读画布的 `GET …/workflow-outputs` 返回 `NOT_FOUND`，消息 `API route not found.`。同画布 Text 编排能力接口返回 `enabled=true`，授权可达。 |
| API 内联 Workflow 轮询器 | 未验证 | 候选的生产入口在自有 DB 连接且 `FORGE_AGENT_RUNTIME_ENABLED` 未关闭时启动 `WorkflowScheduler` 与 `startWorkerLoop`。关闭 Text 能力仍可能保留轮询，`--api-only` 控制静态交付。目标运行参数、PID、构建、并发与实际开关待取证。 |
| 独立 Workflow Worker / 其他同库消费者 | 未验证 | 仓库中的独立 Workflow Worker 入口来自验收脚本。实际部署是否另有独立启动入口、消费者身份、容器/单元、重启策略和镜像标识待核实。 |
| 实际队列和混版安全 | 未验证 | 代码队列为 `server_workflow_jobs`。领取基于 `queued` 与可选项目范围，使用 `FOR UPDATE SKIP LOCKED`。常规轮询调用无项目参数，版本匹配发生在领取后。R1 证明旧 Worker 会误领且失败。实际队列、同库副本和旧消费者是否存在，均需与运维清单及历史租约对账。 |
| Promotion 媒体进程与队列划分 | 未验证 | Ingress、Broker、Decoder 经 Unix Socket 完成媒体验证，其候选职责是隔离解码。实际单元、启用状态和与 Workflow Worker 的并存关系待核验。 |

[API 装配](../../../server/src/index.ts#L66) · [领取 SQL](../../../server/src/modules/worker/lease.ts#L3) · [执行器版本](../../../server/src/modules/workflow-runtime/executor.ts#L21) · [托管 Registry 装配](../../../server/src/modules/workflow-runtime/d2-text.ts#L150) · [能力与托管读路由](../../../server/src/api/business-router.ts#L1158)

## 4. PostgreSQL 与迁移 034

| 检查项 | 状态 | 证据 / 应核验合同 |
| --- | --- | --- |
| 候选 034 SHA-256 | 通过 | 本地候选文件为 `034_workflow_canvas_outputs.sql`，SHA-256 `79b159db992c45e352e24e1bf3a6601cfd71e286cc40395bf87085327e2c0992`，等于全阶段及 R1 Linux 夹具记录。该文件仍未跟踪，当前 HEAD 与本机 `origin/main` 树的最高迁移编号均为 033。 |
| 目标数据库版本与当前 Schema | 未验证 | 需要在确认 DB 与 API/消费者队列物理一致后，用只读角色取 `server_version`、迁移登记名/时间与必要的系统目录。项目读取成功只能证明应用的当前业务读取返回成功。 |
| 目标 034 登记与校验和 | 未验证 | 用 `schema_migrations.version` 精确核对 `034_workflow_canvas_outputs.sql` 及 `checksum`。新版 API 未发布也不能推定 DB 未应用 034。 |
| 目标结构、外键、唯一索引和 Trigger | 未验证 | 核对 `workflow_canvas_outputs`、`workflow_canvas_output_results`、关联的 `workflow_output_slots`、`workflow_execution_snapshots`、NodeRun/Attempt 与`workflow_canvas_outputs_active_object` / `_active_node` 活跃唯一索引、`workflow_canvas_outputs_current_result` 外键，以及实例状态、结果来源、历史不可变、绑定生命周期和绑定一致性五类触发器。 |

迁移脚本会建表并申请 advisory lock，正常 Server 启动与迁移入口分离。R3 使用本地文件指纹和现有证据，没有调用迁移入口。若目标缺少 034 或 checksum 不符，先阻止新版入队/启用，核对预期发布包与迁移账本。未来需要执行变更时交由单独审批与部署流程。 [034 迁移合同](../../../server/src/persistence/migrations/034_workflow_canvas_outputs.sql) · [迁移程序](../../../server/src/persistence/postgres.ts#L70)

## 5. 对象存储及引用

| 检查项 | 状态 | 结果与后续只读取证 |
| --- | --- | --- |
| 实际对象服务、私有 Bucket、环境隔离 | 未验证 | 尚未取得目标存储控制面、私有性/匿名访问策略、角色策略、桶/前缀到目标环境的映射。核对合法访问与隔离需要现有配置或脱敏策略记录。 |
| 实际 API / Worker 配置与权限 | 未验证 | 候选读取 S3 端点、桶、region、path style 和授权材料，运行配置需按身份分别确认。取证可保留密钥配备状态、策略和端点代号。 |
| Material / Output / AssetVersion 一致性 | 未验证 | 目标可由有限现有样本的脱敏摘要确认 `Output Result → 成功 Slot → Material / 对象` 及 Promotion 记录指向确切 AssetVersion，核对同项目、固定版本、MIME、字节/摘要与私有权限。候选 Image 的键为 `projects/<project>/workflow/<material>`，Promotion 固定 `asset_version_materials`。Text 的 Promotion 素材由数据库保存。 |
| 隔离对象写入、回读和权限证据 | 不适用 | R1 RustFS 及 R2 私有草稿拥有写入、摘要一致性和匿名访问拒绝的测试证据，均限定各自夹具。 |

应用的预览与下载签名可能在首次调用时经 `ensureBucket()` 创建桶或写入 Public Access Block/CORS。本轮避开这一路径。后续可由受限存储角色读取 `HeadBucket`、`GetPublicAccessBlock`、`GetBucketPolicyStatus` 和一个已知对象的 `HeadObject`，仅保留脱敏摘要。 [存储适配器](../../../server/src/modules/storage/provider.ts#L27) · [存储服务](../../../server/src/modules/storage/service.ts) · [Promotion 结果关联](../../../server/src/modules/workflow-runtime/promotion.ts)

## 6. Workflow 执行能力、安全与恢复

| 能力 | 状态 | 结果与边界 |
| --- | --- | --- |
| 普通 Text / Image 的 API 宣告 | 通过 | 抽查项目发布可执行的普通 Text、Image、含多参考的 Image Manifest，并返回相应模型条目。画布 authoring 返回 Text 和 Image 配置存在。仅确认 API 宣告。候选 Text 由 `FORGE_WORKFLOW_TEXT_ENABLED` 与项目范围门禁控制，Image 还需要 `FORGE_WORKFLOW_IMAGE_ENABLED`、适配器、私有存储及 Linux 媒体条件。 |
| 新版托管 Text / Image | 不通过 | 对应 Manifest 为 0，托管 Output GET 返回通用 `NOT_FOUND`。R1 隔离测试跑通候选托管 Text/Image 的 Registry、Slot、历史和恢复。 |
| Provider Adapter 与运行身份 | 未验证 | 目标实际角色配置、出站访问、适配器构建、健康与已有历史成功记录未取得；生成调用次数为 0。 |
| Workflow Scheduler、租约与恢复 | 未验证 | 候选支持 fencing、过期租约恢复、已发布 Slot 重用、外部派发未知时暂停。未取得目标实际轮询日志、租约/持续消费、重启策略、故障分类及已提交结果回读证据。 |
| 通用 Run / Node Retry | 不适用 | 抽样 API 明示 `runRetry=false`、`nodeRetry=false`，与候选合同一致。租约与安全恢复单独核验。 |
| Image 媒体配额与 Promotion 安全边界 | 未验证 | 需要核对实际 Linux cgroup v2、`FORGE_OUTPUT_CGROUP_ROOT` 委派、PID/内存/swap 额度、Run/Project/Staging 三项媒体配额，以及 `FORGE_PROMOTION_WORKER_SOCKET`、`FORGE_PROMOTION_ENABLED`、Broker/Ingress/Decoder 身份、socket 权限、隔离 latch 与现有 timeout/Unknown 终态日志。R1 的边界验证基于独立 systemd 夹具。 [媒体配额](../../../server/src/modules/workflow-runtime/output-staging.ts#L17) |

候选 `p09-d1-deployment-probe.mjs` 会调用向 cgroup 写入的能力探针。R3 取证选用现有 unit 状态、cgroup 文件、socket 属性与日志，并保留仅只读权限或由运维导出摘要的边界。 [恢复实现](../../../server/src/modules/workflow-runtime/persistence.ts#L159) · [Promotion 客户端](../../../server/src/modules/workflow-runtime/promotion-worker.ts#L12) · [媒体隔离实现](../../../server/src/modules/workflow-runtime/media-isolation.ts#L6) · [systemd 单元](../../../scripts/p09-media-worker/units)

## 7. 阻断项与最小处理方案

| 级别 / 问题 | 实际证据 | 影响与是否阻断 | 最小处理 | 额外授权 |
| --- | --- | --- | --- | --- |
| P0 · 目标运行面未提供新版托管 Output | 目标 API 返回普通 Registry，托管 Manifest 0，托管读取路由 `NOT_FOUND`。 | 当前部署无法经此入口提供方案 B。阻断当前运行面启用。 | 确认目标发布包的 API、Worker 构建指纹与托管 Registry 对照。候选部署和开关操作另行审批。 | 部署或启用需要。只读取现有构建资料即可先补证。 |
| P0 · 未取得所有消费者版本与队列映射 | 真实消费者清单和重启策略未取得，R1 已实证旧领取器在同队列误领。 | 无法排除新任务被旧进程领取。阻断安全启用与 R4 准入。 | 取得每个 API 副本/独立 Worker/定时单元的脱敏运行版本、队列范围、身份和重启策略。用活跃租约及已有日志交叉核验，先确定是否满足 R1 统一版本条件。 | 需要既有只读访问或运维导出。停止/替换消费者另行授权。 |
| P0 · 目标 034 与结构未取证 | 只有候选哈希和 R1 隔离库证明。目标 DB 未提供只读审计入口。 | 实例/历史写入依赖 034 与对应约束。阻断安全启用。 | 用只读数据库角色核对本报告 §4。若迁移缺失或 checksum 不同，先评审兼容与可回退发布顺序。 | 需授权只读证据入口。执行迁移另行批准。 |
| P1 · Image 存储、Provider 身份与 Promotion 未取证 | 线上 API 宣告可执行的普通 Image，目标桶策略、Worker 身份、Broker/Decoder 运行证据未取得。 | 阻断 Image 输出及资产化验收。 | 提供目标角色/桶策略、同环境前缀、既有对象或日志的脱敏摘要。补 Broker、Decoder、Socket 与 cgroup v2 快照。 | 需只读配置/日志权限或运维代导出。真实 Provider 另行授权。 |
| P1 · 目标恢复与告警证据不足 | 目标缺少租约恢复、终态归因与隔离解除的现有证据。 | 影响抗故障验收。与 P0 同队列判定关联。 | 导出现有恢复状态计数与有限错误分类/事件日志，回对进程构建和租约归属。 | 需只读队列/日志权限。停机或故障注入另行授权。 |
| P2 · 对外系统接口仅回报 API 版本 | `system/info` 只返回服务名和协议版本。 | 不能用其辅助定位部署 SHA。单独不阻断。 | 在现有受控部署台账中记录 API/Worker 镜像 digest、启用队列范围和采样时间，交接时引用。 | 无代码变更。由现有部署负责人提供台账。 |

## 8. 未验证项目和只读取证入口

- **主机/部署管理。** 仍需将实际域名、API 副本、独立消费者、PG 和对象存储映射到所属环境，并取得低权限状态/日志入口。当前 Docker context 均为本机，SSH 配置和历史 Vultr 记录无法把现有访问入口与当前域名绑定。本轮未尝试登录未确认的主机。后续使用与该域名明确对应的既有只读角色、运维控制台或脱敏快照。 [历史入口范围](g03-closeout.md#L9)
- **只读数据库。** 可以在 `BEGIN READ ONLY` 下读取 `SHOW server_version`、`schema_migrations`、`pg_constraint`、`pg_indexes`、`pg_trigger` 和少量现有事件摘要。设置有界 `statement_timeout`，只查预定对象，核对约束已验证、触发器启用及实际连接范围。共享 `application_name` 或一刻的空闲连接不能证明没有其他消费者。
- **生产业务证据。** 未从目标取得生成、存储、Promotion、旧媒体回读、恢复或故障隔离的有效现有证据。保留归属、读权限、签名与原路径安全边界。真实生成与破坏性演练均不属于 R3。

## 9. R4 准入

**Blocked。** 当前目标站点可读、普通 Workflow 已有能力，新版 Output 尚未发布到查验入口。实际消费者、034 与存储/媒体证据不完整。需先补上述已部署环境的只读证据，再作 R4 准入决定。R3 结束在审查与文档交付，未变更代码、服务、环境变量或部署，未执行迁移、生成、提交、创建 PR 或合并。
