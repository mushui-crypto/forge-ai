# P09-C02-04｜Workflow Results & Asset Integration

> **当前状态（2026-11-13）：** C02-04A 与 B 开发验收已关闭，B 的生产发布仍阻断。D1 整包未关闭，G03 非生产审查已关闭。下方各节为历史方案和检查点。见 [Phase 09 状态总表](acceptance-status-2026-11-13.md)和[当前实施计划](implementation-plan.md)。

## 2026-11-13 产品批准媒体 GET 请求级授权

**当前准入为 B1 Approved for Development。** 请求级授权和对象完整性已通过真实 D1 专项。C02-04B 为 In Progress / Blocked for Final Acceptance，P0-02 仍是集成验收 P0 / Not Verified，业务接线等待产品下一步指令。

原 B1 媒体消费者准入中的「读取后撤权拒绝」按请求级授权判定。授权检查点在会话、用户、项目成员与已提交媒体来源核对完成时。检查点在撤权提交之前的 GET 可完成，撤权提交后到达检查点的 GET 必须拒绝。每个请求独立判定。B1 的其余条件与 P0-02 的集成验收安排继续适用。

批准来源为产品负责人本轮指令《P09-C02-04B B1 门禁修订与最终缺口补证》。原条款、历史结论及证据保留在下文。见 [契约修订与最终门禁复审](c02-04b-b1-final-gate-2026-11-13.md)。


## 2026-11-13 B1 门禁阶段调整与当前准入结论

产品负责人在《P09-C02-04B B1 门禁阶段调整与开发准入》中批准，仅将原 B1 开发准入 P0-02 移至 C02-04B 集成验收 P0。状态保持 Not Verified。待业务接线完成并有真实 FORGE AI Server API 实例后，以实际健康 HTTP 请求验证带任务 Worker 崩溃和 decoder 子组 OOM 期间的持续可达性。验收标准及证据要求沿用下文。P0-01 保持 Pass，复用 [Vultr 实机记录](d1-evidence/c02-04b-runtime/b1-monitor-final.json)。

B1 当前仍 Blocked。原媒体消费者准入所需的媒体 GET 期间撤权及读取后拒绝成功的直接证据仍缺。已验收 Worker 的 S01–S08 与既有 D1 回归继续在各自验证范围内有效。C02-04B 仍 Blocked for Final Acceptance。准入逐项判断、其余待补证与最小接线方案见 [B1 复审](c02-04b-b1-admission-review-2026-11-13.md)。下文保留原始条款和历史状态。


> **OD-03 修订（2026-11-13，产品负责人批准）**：仅 C02-04B 独立 PNG/JPEG Worker。监管接受并开始执行启动请求时，以单调时钟固定绝对截止。启动、读取、结构/CRC、完整像素与元数据检查共用 30 秒。到期禁止成功并立即整组终止。清理同时受终止后 2 秒和请求起算 32 秒上限约束，仅用于回收与确认。超窗锁定执行名额和隔离环境，记录安全事件，人工处理。超时、取消、异常退出均不可成功。实际越界样本判失败。下文旧数值保留为历史或独立 Worker 范围外的 D1 约束。


## 2026-11-13｜C02-04B Media Worker 最小环境准备方案（待确认）

**状态：设计/环境准备清单，Draft / Pending Product Confirmation；Worker 未开发、未接 Workflow、未部署、未解码或注入故障。** 只检查既有 PNG/JPEG、Fail Closed、D1/B 阻断、对象存储及 Worker 调度代码。本方案不解除 C02-04B Blocked，不宣告 D1 媒体资格通过。E1-A 已由产品于 2026-11-13 确认 Accepted / Closed，不复测；C02-04A Closed，D1 非媒体通过/整包未关闭，E1-B/Review Deferred，G03 Planned。

### 1. 已有能力：复用与缺口

| 能力 / 文件 | 已有实现 | 最小复用 / 不能据此宣称完成 |
| --- | --- | --- |
| `server/src/modules/workflow-runtime/image-decode.mjs` | sharp 已锁在依赖中；cache(false)、concurrency(1)，只准单页 PNG/JPEG；metadata 尺寸限制后以 raw 输出遍历完成解码，failOn warning、解码内部 9 秒、原始解码字节预算 | 复用现有独立 decoder 程序和依赖，不新建转码/编辑引擎；raw 只用于验证并丢弃，不是图片编辑/新输出。截断/尾随异常是否全部拒绝仍需真实资格测试 |
| `media.ts` / `media-isolation.ts` | 已 spawn 独立 decoder，隔离挂接/首次 RSS 监控成功前不喂图片；Linux 真 cgroup v2 检查、memory.max=256 MiB、swap=0、oom.group=1、pids.max=32 逐项读回；超时/取消/监控失败杀子进程 | 可复用准入和监管规则；不是已存在的独立 Media Worker 服务。当前 kill 单 child 与组清理不能直接当“整进程树安全终止”证据；独立进程不是主服务整体资源故障边界的证明 |
| `media-admission.ts` | 默认最多 2 active、8 waiting，排队等待最多 30 秒；可配置 concurrency=1，溢出 transient、取消释放 permit | 复用现有有界 permit 机制；独立 Worker 候选并发 1，无需新通用队列/任务编排。现有全局默认不在本轮改动 |
| `storage/provider.ts` | `readObject(key,maxBytes)` 真 GET、10 秒读取超时、增量计数限字节后返回；inspect 流式 hash/size，PUT 有 create-only | 复用受控只读 GET；服务端从项目引用解析 key，客户端不得提交 URL/key。Worker 不调用 ensureBucket/PUT/Copy/Delete，不拿生产写权限；现有 reader 尚无调用者 AbortSignal 参数，整体取消/期限的最小适配要在未来实施时明确，不能假称已支持 |
| `output-staging.ts` / `outputs.ts` / `output-quota.ts` | manifest 冻结、固定身份、GET/SHA/size/解码核对、项目/Run/staging 配额、同事务发布、simulation 与来源账本 | 复用规则和未来集成接缝，不从环境原型执行 staging/publish，不创建第二份账本，不提前开发媒体 Promotion |
| `output-reader.ts` | Owner/Editor 与同项目 output 查询，真实 GET/hash/size、完整解码、返回前复核权限 | 复用权限时序和拒绝规则；当前 API 内仍会取整份 bytes 并调用监管器，未来接独立 Worker 需窄适配；不得把解码搬回 API 或本轮启用此路径 |
| `server/src/index.ts` / `modules/worker/poll-loop.ts` / Runtime scheduler | 当前正式启动器把 Agent runner、WorkflowScheduler 轮询装配在 API 进程；poll-loop 可复用启停/退避，scheduler 有 lease/fencing/恢复 | 现有 Worker 抽象不等于独立 OS 部署。只复用生命周期风格；本最小安检不 claim Workflow Job、不修改 Runtime、不建复杂调度/新迁移 |
| 既有验证脚本 | `scripts/p09-d1-linux-resources.mjs`、`p09-d1-deployment-probe.mjs` 已有 Linux/cgroup/OOM/监控/超时/边界测试候选 | 只读核对；它们会实际解码/故障注入，**本轮不运行**。默认双并发断言也不能原样当成单 Worker 配置的资格 |

### 2. 最小架构（拟议内部接口，非冻结合同变更）

受控测试驱动/未来领域调用方 **只传媒体引用** → 独立 Linux Media Supervisor → 单任务 decoder cgroup → 有界结构化结果。主业务 API 不接收或解码原始图片；本轮不接入该调用链。拟采用主机内部 Unix socket 的有界请求/结果，不新增公开 HTTP API、消息系统或数据库队列；跨主机协议不在本原型范围。

- 输入候选：requestId、projectId、actorId、受控 outputId/materialId、预期 SHA-256/byteLength、固定 policy/环境指纹及截止时间。均由可信服务解析/核对；引用不能被客户端改成任意路径/URL/storage key，Simulation 不接受自报。
- Supervisor 独立于 API 的进程/服务单元；仅接可信本地调用，GET 前核对当前项目、资源和动作权限，用服务端只读测试存储身份取得原字节，在自身预算内核对大小、SHA、声明/真实格式；再将字节经 stdin 送入已隔离 decoder。GET 中撤权后，返回前重查并拒绝成功/交付。单次安检不持有长业务写事务。
- decoder 复用 image-decode.mjs，必须在内存/PID/超时/监控全部就绪后才能读输入；无 DB/对象存储/模型凭据、无网络出站、不可写 cgroup 配置，不接触真实用户媒体。文件系统仅运行依赖与有界临时空间；由管理员/服务管理器预置可信 supervisor 与低权限 decoder 边界，不能让解码进程自行提升限额。
- 结果候选：requestId、来源摘要与 policyFingerprint、outcome（verified / rejected / unavailable / cancelled）、实际 MIME/宽高/像素/size/SHA 与有界错误码/耗时。stdout 异常/非零退出/字段不完整/旧身份均拒绝，不回传原始 bytes、路径、凭据或 stack。Supervisor 记录有界资源事件，业务调用方不能把 verified 当成正式 Material/Version/成功 Receipt。
- MVP 不持久化新的任务队列/缓存成功资格；重试原引用时重新校验权限、字节、完整解码及当前隔离资格。主进程监控失效/decoder OOM/超时/崩溃一律 Fail Closed，并由位于 decoder 组外的 supervisor 终止整个任务组、确认无残留、释放 permit。Supervisor 本身崩溃时由组外服务管理器清理；不能只依赖内存 finally。
- 不支持视频/音频/3D、编辑、缩放/转码、AI 调用、内容合规审核或复杂编排。仅安检，无正式 Material/AssetVersion/业务 Receipt 写入口；后续 B1 集成另行授权。

### 3. Linux 环境前置条件（未提供合格目标机，不部署）

现有仅 [历史 probe](d1-evidence/deployment-probe.json)：darwin/arm64、monitor=true、isolation=false、media disabled。本轮未收到新的可访问 Linux 目标及资格材料；这不是对外部所有主机的盘点，不用本机再次探测推断远端。**没有环境证据，就只交付准备条件；不重试 Mac Docker Desktop、不重做失败 cgroup/VM 实验。**

环境提供者准备一台隔离 Linux 测试主机或既有 Linux VM（不是重开本机 VM 试验），交付以下材料后再申请执行：

1. 明确主机负责人/测试授权/访问方式、内核与架构、Node/lockfile/sharp/libvips 版本指纹；运行依赖与现有 lockfile 一致，不新增依赖，不以“装了 Docker”作为条件满足证据。
2. 真 cgroup v2 文件系统、独立可写委派子树和 `memory` / `pids` 控制器，在父级启用所需 subtree controllers；能创建子组、写限值并读回、挂接 PID、读取 `/proc/PID/cgroup`，不向应用开放宿主根 cgroup 管理权。兼容现有 `FORGE_OUTPUT_CGROUP_ROOT`，不使用布尔开关伪装支持。
3. 支持 memory.max / memory.swap.max / memory.oom.group、pids.max，以及 memory.current/peak/events、pids.current/events；可确认整组终止及空组清理。对新原型建议要求 cgroup.kill；若目标缺失，不临时回退单 PID kill，另审等价整组终止方案。监控 `ps` 与现有超时策略可用；监控失效关闭。
4. API 与 Media Supervisor 位于独立 sibling 资源组，decoder 在媒体组内独立子组；不得把 API 放入 decoder 的 OOM 域。父级/主机容量须覆盖主服务既有预算 + 媒体服务候选 512 MiB + OS/存储缓冲余量；明确 CPU 与临时空间约束及隔离的只读测试对象存储，不能把 512 MiB 当整机要求。CPU/IO 共享仍需通过主服务健康对照证明，无“cgroup 配好即绝对无影响”承诺。
5. Supervisor 由组外服务管理器监管；取消/超时可清理全部任务进程并确认 permit 不泄漏。decoder 不具有修改父组限制或访问主服务秘密的能力；测试资源、数据库、对象前缀与用户/生产数据隔离。
6. 提供可复核的配置和能力清单（不是 Passed 报告）：可用委派路径、controllers/subtree_control、限额读回、PID/TID 归属、监控/终止能力与依赖指纹；没有这些材料不执行真实媒体资格/故障实验。

以上接口语义按 [Linux 内核 cgroup v2 官方文档](https://docs.kernel.org/admin-guide/cgroup-v2.html) 核对：控制器需实际启用；memory.max 约束内存，pids 计数包含线程；cgroup.kill 可终止子树。它们不是现有部署已验证的事实。

### 4. 候选值、现有要求与资格：不混为通过

D1 原设计数值最初属于 OD-03 提案，已落实到现有安全实现与 B1 门禁；本轮把它们作为**不得放宽的现行安全基线**，不伪称找到了单独冻结这些数值的 Approved ADR。Approved ADR/Graph/GD-02/SQL 及原安全文档均不改；若后续确认另有冻结条款，以其原文优先，任何冲突先报审。

| 项目 | 用户候选值（未验证） | 现有实现 / 门禁 | 最小兼容建议与差异 |
| --- | --- | --- | --- |
| 格式 | PNG / JPEG | 单页 PNG/JPEG 完整解码 | 一致，仍需真实资格，非内容合规审核 |
| 单文件 | 20 MiB = 20,971,520 bytes | 50 MiB = 52,428,800 bytes | 候选更严格；可作为原型入口的窄上限待确认，不改既有 50 MiB 合同/代码；20–50 MiB 不获本原型支持，不宣称原 50 MiB 范围已通过 |
| 总像素 | 33,000,000 | 40,000,000，单边 <=16,384 px，单页 | 候选更严格；保留单边/单页约束。33–40 MP 未获本原型支持；实际合成峰值尚未验证 |
| Worker 内存 | 512 MiB | 单 decoder 256 MiB；最多双并发累计预算 512 MiB；JS heap 128 MiB 不能代替 native 限制 | 若512指**单 decoder**则冲突，不采用。建议512仅作 Supervisor+读取缓冲+decoder 的整媒体服务父组候选，单decoder仍256硬上限；是否足够须实测，不是借总额放宽子组 |
| 单任务超时 | 15 秒 | 外部解码墙钟10秒、内部sharp 9秒；对象 GET另有10秒、准入排队最长30秒 | 15若作解码deadline则冲突，不采用。若作含GET/解码/清理的整体任务deadline，只能是另一个待确认外层上限，解码仍<=10秒且受剩余deadline约束；现有GET接口需最小取消适配，不能把10+10误算成天然满足15，也不能拼接独立超时无限延长 |
| 同时执行 | 1 | 默认2，可配置为1 | 更严格；拟单进程全链路active=1，不接受第2个任务隐式超配；排队不计执行超时，仍受有界等待/取消约束。现有队列参数不在本轮改动 |
| PID/TID / swap | 候选表未给 | pids.max=32、swap.max=0、oom.group=1 | 保留现行限制；实际sharp线程预算与服务父组总task额度须验证，不能只数进程或用heap替代内存 |
| 项目/Run/staging配额 | 候选表未给 | mediaPolicy 缺明确配额即关闭 | 不因独立安检绕过原Runtime门禁；原型测试输入/临时空间也须有配额，正式集成继续原配额/发布规则 |

**实际环境能力：未获新证据。已验证安全参数：本轮无新增。** 更严格的候选也不自动等于支持这些上限下的正常处理；若256 MiB无法完整解码33MP，应先报告可支持范围或失败，不能提内存上限/降采样绕过。已关闭 Text/A 不替代媒体容量资格。

### 5. 可执行准备顺序与阻断项

- 当前交付：确认复用边界、参数差异和[安全清单](acceptance-matrix.md#media-worker-最小安全验收只定义全部-planned--not-run)，全部为文档；不新增脚本/服务配置或测试夹具。
- 下一步先由产品确认本最小架构、20 MiB/33 MP窄范围、512父组/256子组的含义及15秒是否仅外层deadline；任何放宽现有安全基线的方案不获本轮授权。
- 环境提供者准备上述 Linux 主机与委派/监控/版本/容量材料；**本轮不进行任何部署或探针**。材料缺失保持 Blocked，不反复试本机环境。
- 仅在另外明确授权后，开发独立安检原型及环境验收驱动；不接Workflow、不建Promotion API、不写正式Material/Version/Receipt。原型测试仅合成PNG/JPEG及可控故障。
- 再另行授权执行目标环境资格：正常两格式、边界/损坏、native OOM/PID、超时/监控故障/取消、整组清理、主服务健康对照、撤权与无业务副作用及重试。保留源码/依赖/政策/环境指纹、实际结果与资源事件；probe 单次成功不是资格。
- **实际解除 C02-04B 还缺：** 合格 Linux 与媒体实测资格（含限定实际支持范围）、权限/对象损坏/恢复等消费者证据、产品确认准入/依赖门禁及独立 B1 开发授权；随后还需媒体Promotion实际实现与专项退出验收，才可申请B验收。独立Worker原型通过不自动关闭B或D1整包，尚未开发的Promotion退出测试也不倒置成原型设计前置。

当前仅具备提交方案评审的条件；尚不具备直接启动 Worker 开发/部署的完整条件，且本轮明确未授权。未运行 E1-A、全量测试、解码、环境探针/故障注入、Typecheck/Lint/Build；未改业务代码/冻结契约/数据结构/迁移/证据，未提交/推送/合并。完成后停止，等待产品确认。

Notion 同步：已成功更新既有 [FORGE AI 产品版本路线图](https://app.notion.com/p/411ac9046c55812aa3c6cdbab9339cdb)，将原 E1-A 验收记录更新为产品 Accepted / Closed（2026-11-13），新增本轮 Worker 环境准备方案/参数差异/待验收条件；未新建页面，Worker 未标开发或验收，B/D1/G03 状态不变。

---

## 2026-11-13｜C02-04B 最小准备范围（当前，待产品确认）

**状态基线：C02-04A Accepted / Closed（本轮用户明确产品已确认，Notion 路线图一致）；C02-04B Blocked；D1 非媒体通过、整包未关闭；G03 Planned。** 本轮仅范围确认，B0 功能开发未启动。B0/B1 为 B 内部工作分组，不新增阶段，不把本方案标为 Approved，不重新设计 D1 或讨论 A 的已验收契约。下方早期 A 未实施/Blocked 文案保留为历史。

### 已有能力与复用边界

| 能力 | 现状 / 源码依据 | B 的复用边界 |
|---|---|---|
| 稳定 Output 身份 | `outputs.ts` 的 frozen manifest、Batch/Slot；021 的 outputId 主键、batch/port/item 及 project/node/attempt/port/item 唯一约束；Slot 已含 material_id/hash/size/MIME/width/height/simulation | 复用身份，不新建输出账本，不回填或改写成功 Attempt/Run。媒体结构存在不等于媒体安全已验收。 |
| Promotion 事务/幂等 | `promotion.ts`：project/key advisory lock、payload hash、持久 Receipt；`business-router.write` 同 PoolClient 的授权、资产服务、成功审计；A 四项恢复补证已通过 | 复用算法、事务与响应形状。现实现仅 `text@1`，`C02-04A-Promotion/text-output` 是 A 的专属命名空间，不能把媒体请求伪装成 Text receipt；B 的 operation 注册与实际路由分发属 B1，不能直接调用 Text 函数消费媒体。 |
| Material / Asset / Version | `ServerModeService.createAsset/appendAssetVersion`、不可变版本、既有 Specification、Material association/reference、revision 检查 | 复用 tx-bound 服务和数据结构，不重构 Asset Service。媒体来自已有 Material，不照搬 A 的 UTF-8 Material INSERT。 |
| S3-compatible Storage | `provider.ts` 已有受限完整 readObject、SHA/size inspect、create-only PUT、短时签名链接；`output-staging.ts` 有冻结/配额/PUT/GET/hash/完整解码；`outputs.ts` 同事务发布媒体 Material 与 Slot | 接口/实现可复用，媒体发布安全仍 Blocked。最小 Promotion 建议复用已提交对象与 materialId，不新 PUT/CopyObject；不构造 PG+S3 全局事务。 |
| 类型/元数据校验 | `image-decode.mjs` 完整 PNG/JPEG 解码及尺寸/像素限制；`media.ts` 超时、内存、并发与监控 gate；通用 Storage sniff 只识别签名/类型 | 安全实现候选已存在但目标环境资格未过；sniff、metadata 或非媒体通过证据不能替代完整解码与硬隔离。 |
| 来源追踪 | operation → batch/slot simulation；Material.mock；Version 的 workflowExecutionId/taskRunId；A receipt/reference 保存 batch/output/node/attempt/port/item | 保留可信派生与 Simulation，不接收客户端自报 mock/source；不制造 Invocation。通用 `StorageService.linkVersion` 明确拒绝 mock Material，B1 要实现窄范围受信 Workflow 关联，不能关闭这道通用保护。 |
| 已提交媒体只读查询 | `GET .../executions/:id/outputs` 已返回 committed slots 的 outputId/port/item/dataType/simulation，隐藏正文/key；`GET .../outputs/:id/content` 已有 Owner/Editor 授权、GET/hash/size/隔离解码及读取后复核权限 | 摘要元数据可复用；content 是待资格的真实字节链路，当前不可视为可用媒体预览。它返回 base64，不能作为公开 Promotion 输入；也尚未逐项比对 decoder 宽高与 Slot 元数据，B1 要补完整一致性断言。 |

源码锚点：[Promotion](../../../server/src/modules/workflow-runtime/promotion.ts)、[Output](../../../server/src/modules/workflow-runtime/outputs.ts)、[Reader](../../../server/src/modules/workflow-runtime/output-reader.ts)、[Storage](../../../server/src/modules/storage/service.ts)、[Provider](../../../server/src/modules/storage/provider.ts)、[媒体隔离](../../../server/src/modules/workflow-runtime/media-isolation.ts)。这是静态核对，不是本轮媒体测试结果。

### B0：安全资格无关的最小准备（建议授权后开展）

| 项目 | 实现什么 / 为什么现在需要 | 复用与业务代码影响 | 最少验证 |
|---|---|---|---|
| B0-1 输入/返回及内部类型 | 记录现有 POST promote 的共同输入 `outputId/name/description?/tags?`、路径 project/execution/output 与 Session/CSRF/Idempotency-Key；返回沿用 asset/specification/version/material/sourceOutput。媒体候选限定 `material.image@1` + PNG/JPEG。内部候选描述只保留必要身份和可信元数据；避免客户端决定 storage key/hash/mock/source | 复用 A 的公共输入/返回模式及现有 MaterialRef/AssetVersion；将来至多新增未接线的内部类型，不扩展冻结必填字段、不注册媒体路由。本轮仅设计文档 | 未来类型变更 Typecheck；最小类型正反例：两 MIME 接受，其他类型拒绝；不调用解码/Storage/DB |
| B0-2 纯数据映射与拒绝规则 | 明确 Slot/Material → Asset 创建参数、来源/receipt 的字段映射，避免 B1 临时相信浏览器元数据。纯函数只生成候选参数，不能返回“已安全验证”或触发提交 | 复用资产类型和来源字段；未来可加未接线路的纯 mapper，不改现有 Service/Repository/Runtime；不抽通用媒体框架 | 未来纯单测覆盖 PNG/JPEG 映射、mock 继承、多值 itemIndex、Slot/Material 项目/身份/hash/size/MIME/宽高矛盾拒绝；无真实字节/网络/落库 |
| B0-3 fixture 与专项用例清单 | 小型合成 JSON 元数据 fixture，列出正常、跨项目、未提交、缺 Material、metadata 不一致及 simulation；把 B1 的真实安全用例映射至原 AS-01～09 | 复用既有测试风格，fixture 明示“无字节、无资格证明”；仅测试代码/清单，不生成 PNG/JPEG、不运行 Worker | 未来 fixture + mapper 同一套纯单测即可；不重复跑 PG/Chrome/媒体专项 |

**本轮完成的是上述准备项的范围与映射设计，未新增类型、mapper、fixture 或业务实现。** B0 不增加 UI，不改 Text 路由，不将“metadata 合法”转换成媒体可消费资格。

### 媒体字段映射（B0 设计，B1 才接线）

| 权威来源 | 目标 / 约束 |
|---|---|
| project/execution/outputId、batchId、nodeRunId、attempt、portId、itemIndex | 服务器查询已提交且源 Attempt succeeded 的精确 Slot，来源写入 sourceOutput/receipt/reference；允许原 failed/cancelled Run 的已提交成功节点另存，保持 A 已确认规则，不接受 unknown/未提交候选 |
| Slot.material_id ↔ 同项目 Material.materialId/uri | Version.material.id/uri 复用原 Material；不复制对象、不分配第二 Material、不接收任意 URL/key；素材必须仍 referenced/verified，拒绝 deletion_pending/deleted |
| Slot.sha256/byte_length/media_type/width/height ↔ Material.sha256/sizeBytes/mediaType/actual | 字段逐一一致；B1 再以受控 GET/hash/完整解码核对实际对象。Version.actualMetadata 取核验后的 width/height/format/sizeBytes；PNG→png、JPEG→jpeg；不信客户端 MIME/尺寸 |
| operation/batch/slot simulation ↔ Material.mock | 可信来源一致继承 Version.material.mock 与回执 simulation；矛盾拒绝，不把 false 自报视为真实生成 |
| Workflow execution.task_run_id 与源身份 | Version.source.kind=workflow、workflowExecutionId、taskRunId；详细 lineage 留既有 receipt/reference，不给冻结 Version 增必填字段 |
| 用户名称/描述/tags 与已确认目标意图 | 只影响既有 Asset/Specification/版本创建参数；首个可交付切片建议“既有 committed PNG/JPEG → 显式新建资产”，具体图像规格默认值 B0 记录待确认，不直接复制 Narrative Text specification |

### B1：仍被资格阻断的工作

1. **真实字节链路**：合成 PNG/JPEG 经真实隔离解码、私有存储读取/持久化、摘要/尺寸一致性、媒体正文/预览/下载；包括使用 Fake Executor 产生图片，Fake 不豁免媒体安全。
2. **媒体 Promotion 接线**：资格成功后才开放 PNG/JPEG 分发；受信校验后用已有 Material，同一 PG 事务创建 Asset/Spec/Version、pin/association/来源引用/Receipt/审计。最终事务重查 Session/权限、源归属和 Material 可用性，并与删除/清理串行化；不在长 PG 事务内做对象网络 I/O，不新建事务系统。
3. **媒体专项验收**：真实存储内容损坏/丢失、GET 期间撤权、pin/delete 竞争、来源继承、同键并发/异载荷冲突、事务回滚、提交响应丢失和服务重启、Chrome 保存/刷新/固定 Canvas 引用；复用 A 的测试方法而非把 A 结果算 B 通过。
4. **原计划其余功能**：追加版本/CAS、Runtime image/save-asset 与 asset-version 输出时序仍保留在 B1 待确认范围；不因推荐先做“显式新建”而取消这些既有验收要求，也不提前实现。冻结成功时序如需变更则停止报审；本轮不重新讨论 A。

### 最小解除阻断条件：区分准入与退出

**B0 准入只需产品确认本表范围**；它不解除 C02-04B 的 Blocked。建议下一轮仅授权 B0，安全资格未有外部新证据时不继续环境排障。

**B1 开发准入最少需要：**

- 由可提供该能力的目标测试运行环境提供既有机制所需的真实硬隔离、监控与明确配额；引用现成资格报告/配置指纹，不在本轮重研 Docker/cgroup/VM。现有证据 [deployment-probe.json](d1-evidence/deployment-probe.json) 为 darwin/arm64、monitor=true、isolation=false、media disabled，仍不能准入。
- 在该目标环境完成限定媒体资格：PNG/JPEG 完整 GET/hash/size/MIME/尺寸/像素验证，超限/截断/错 MIME/不支持格式拒绝；50 MiB、16,384 px、40 MP 硬边界，单 decoder 256 MiB / 双并发 512 MiB 预算、10 秒超时，原生内存 OOM/监控不可用/超时/取消安全终止与 permit 释放；无资格/配额时 fail-closed。排队单测与 probe 不替代真实解码峰值资格；不要求全尺寸×全并发×全故障穷举。
- 媒体消费者最小证据补齐：受控对象缺失/损坏拒绝、读取后撤权拒绝，代表性已知候选换主恢复且不重执行、暂时不可读保持 blocked/unknown，不自动付费重调。既有非媒体证据复用，缺失的媒体分支仍须直接证据。产品确认本次准入证据/依赖门禁并**单独授权 B1**；不将媒体资格通过自动等同 D1 整包关闭或 B Accepted。

**B1 实施后退出条件**是上述 Promotion/权限/来源/原子性/幂等/Chrome 定向专项通过且无 P0/P1，再提交产品验收；不把尚未实现的 Promotion 测试列为开始实现前必须完成。其他阶段及 D1 整包保留独立门禁，不默认全量回归或双轮浏览器。

### 本轮执行与同步

仅更新本文件、Phase 09 总实施计划/验收矩阵及 A 产品关闭状态注记；没有代码变更，**未运行测试、Typecheck、Lint 或 Build**。保留全部未提交修改；未启用媒体、真实 Provider、生产写入或 E1/C03/D2/G03，未提交/推送/合并。已同步到既有 [FORGE AI Notion 路线图](https://www.notion.so/411ac9046c55812aa3c6cdbab9339cdb)，新增顶部 B 最小准备范围节，保留 A Closed 与 B Blocked，明确 Draft / Pending Product Confirmation；没有新建页面或改变其他阶段状态。

---


## 2026-11-13｜A 开发前验收与实施边界（最新）

产品已原则批准 A/B 范围方向：A 仅用户选择的叙事 Text，创建真实 UTF-8 Material 与不可变 AssetVersion；JSON/Boolean 只读；允许 failed/cancelled Run 已成功提交节点主动另存；Simulation 不变。具体 TR/接口及 D1 非媒体门禁例外未正式批准，本阶段仍 **Approved / Blocked by D1 + GD-02**。

[C02-04A 最终门禁报告](c02-04a-development-gate-final-report.md) 完成来源/引用/恢复补证和双轮记录。固定资产 mock=true→Text simulation=false 为必要阻断，先另获 D1 最小修复授权并重新验证，不能开始 Promotion。A 的 AS-01～09 适用断言仍待实现后验收：真实 txt 完整回读、单事务 Version/refs/receipt、同意图去重/CAS/回执丢失、可信来源/权限及 Canvas 固定版本恢复；不提前增加文本 save-asset 节点。B 等媒体硬隔离资格与独立授权。下方历史范围/依赖记录不代表本轮已批准变更。

## 2026-11-13｜A/B 分范围门禁评审补充（待批，不实施）

最新推荐见 [D1 策略落实与分范围评审](c02-04-scope-gate-review.md) 和 [DP 对照](acceptance-matrix.md)。产品失败成本原则已确认，具体范围/技术契约/门禁修订未批准；本阶段仍 **Approved / Blocked by D1 + GD-02**，D1 仍 Acceptance Blocked，媒体 fail-closed。A/B 只是本阶段内部待批标签，不新增正式阶段，不放宽 E1/C03/D2 依赖。

- **A 候选：** 非媒体可信读取与固定 outputId；首版仅用户显式选择的叙事 Text→UTF-8 txt Material→不可变 AssetVersion，JSON/Boolean 仅读取。需真实对象回读、既有 journal/orphan/receipt 准备、单 client 领域提交、Simulation/来源、CAS/引用/权限和故障查账；不是把 inline 值直接塞入 Version，也不是已可开发。
- **B 候选：** 原 PNG/JPEG/image/save-asset 范围；共用 promotion 提交核心，已有图片 Material 不重新生成。硬资源隔离、完整媒体校验/撤权与必要故障证据通过后才能申请进入；A 不调用或绕过解码器。
- **有效结果另存候选：** TR-05 推荐允许终态 failed/cancelled Run 中已提交、源 Node/Attempt succeeded 且可读取结果被用户逐项另存；原 Run/TaskRun/输出历史不回写，不自动保存全部候选，不自动付费重调。其他 unknown 分支仍阻断，不能把 unknown 源当成功。
- **门禁建议：** 先批准 A 范围与 D1 非媒体依赖例外、TR-01～05，再补齐非媒体适用 DP/同版两轮并由产品确认后仅开发 A；A AS 退出与 B 媒体准入分别验证，最终 C02-04 整体验收仍独立确认。未批准继续沿下方原图像首版整包门禁。

AS-01～09 编号不变，A 的 AS-03 明确为 txt 真实存储；B 保留媒体和 Runtime save-asset 的独立证据。所有 Promotion/AS 实现仍 Planned / Not Run；本轮不新增路由/迁移/资产写入。下方旧 image-only 与 succeeded-only 文案保留为原范围/候选历史，不是本次新推荐已获批准。

## 2026-11-13｜接口与事务方案待审，仍 Blocked

[技术评审材料](c02-04-technical-review.md)已完成现有 tx-bound Server Asset Service 审查、可信输出定位、固定版本、Promotion 幂等/CAS、同事务发布、恢复与 Simulation 来源方案，以及 AS-01～09 待执行条件。推荐复用既有 PG client/journal/receipt，不另建事务或恢复系统；TR-01～05 等待评审，不构成开发授权。[D1 非媒体专项](d1-nonmedia-convergence.md) 43/43 仅补非媒体基础证据；D1 保持 Implementation Complete / Acceptance Blocked，媒体 fail-closed，本阶段不启动业务实现。

## 2026-11-12｜当前状态：C02-03 已关闭，D1 / GD-02 设计待审

产品本轮明确确认 C02-03 **Approved / Closed**；已只读核对 Notion 最新关闭记录（页面最后编辑时间 2026-11-12T11:35:57.133Z，verification: unverified），与用户指令一致。关闭依据沿用原实施报告/历史测试证据，本轮没有重新执行功能验收；以下较早的“等待产品确认 / In Progress / Ready”记录保留为历史，不再表示当前状态。Notion 仍由 ChatGPT 维护，本轮未写远端。

D1 技术设计已形成 **Draft / Pending Review**：[D1 模型、代码审计、API 与 DP-01～08](d1-run-output-persistence-design.md)；[GD-02 时序、状态机、失败恢复及契约差异](gd-02-output-commit-contract-draft.md)。D1 是能力包，不新增正式编号。既有成功 Attempt JSON 已持久化；媒体值/稳定输出身份/提交恢复尚未实现，不能把本轮设计记作功能通过。

当前：C02-04 **Approved / Blocked by D1 + GD-02**；C03 **Approved / Blocked by C02-04 + E1**。顺序保持 C02-03 → D1（含 GD-02 审查）→ C02-04 → E1 → C03 Fake 工程验收 → D2 → 独立真实 AI 生产验收。P09-F 为 Production Readiness & Operational Assurance，退出细则仍待定；Studio/同步/草稿未覆盖项仍在 Backlog。

本轮仅申请 OD-01～06 技术审查：类型化成功/版本门槛、输出与快照扩展、首版媒体/配额、已知暂存恢复的 fencing、Fake 来源兼容、清理保留策略。没有修改 Approved ADR/Graph Contract、业务代码或历史证据。GD-02 尚未批准；D1 未实施，DP 全部 Planned / Not Run，C02-04 不解除阻断。

## 历史记录｜2026-11-12 C02-03 实施与验收记录索引

Canvas 固定 v2 Revision 的预检、同键启动、正式 Run/NodeRun 状态投影、取消、刷新与历史恢复已实施。Local 明确不支持执行；生产 Registry 仍无启用的 Workflow Executor，Fake 仅隔离测试装配。Run Retry / Node Retry 保持安全禁用。实际接口、EX-01～09 证据、Chrome 和连续两轮回归详见 [C02-03 实施与验收报告](c02-03-canvas-workflow-execution.md)。本地状态保持 **Approved / In Progress，等待产品验收确认**，不自动关闭或进入 D1。

## 历史记录｜2026-11-12 Approved 治理及 C02-03 开发授权

已读取 Notion 路线图最新“治理收敛｜新增决策批准”节（last edited：2026-11-12T10:59:16.111Z）。D1 为 C02-04 前置能力包/门禁，不新增正式阶段；C03 负责 Fake 工程业务闭环；P09-F 当前规划名为 **Production Readiness & Operational Assurance**，负责生产就绪及部署/监控/故障恢复/隔离/安全/容量/备份/回滚保障，详细退出标准待定；D2 负责真实 AI Workflow Executor，真实链路另行验收。Studio v2 编辑、实时通知、跨页刷新和草稿冲突协调的未覆盖部分进入 Backlog。

GD-02 为 C02-04 的技术设计门禁，具体 Output Commit→可选 AssetVersion Commit→下游读取时序尚未批准，不阻断 C02-03 Fake JSON。批准依赖仍为 C02-03 → D1（含 GD-02 审查）→ C02-04 → E1 → C03 Fake → D2 → 独立真实 AI 验收，无循环；F 不重复业务验收。原五项 Superseded 和关闭历史保留，不新增 D/E 正式编号。

本轮明确授权 C02-03 实施，状态 **Approved / In Progress**；C02-04/C03 保持既有 Blocked。下文上轮 Draft/待确认/本轮仅规划等记录为历史；已批准的上述职责方向以本节为准，具体技术契约和 F 退出标准仍未批准。不修改 Approved ADR/Graph Contract，不实施后续能力，不自行宣布 Closed。

## 历史记录｜2026-11-12 治理收敛草案（已由顶部批准更新）

已重新读取 Notion 最新正式治理节，现有编号、六项批准决定、状态与依赖继续有效。[治理收敛记录](governance-convergence.md) 登记新增差异、D1 最小门禁、C03/F 边界、真实 AI 验收归属及未覆盖需求。GD-01～05 是治理记录 ID，不是阶段号；新增建议为 Draft / Pending Approval，不能当作 Approved 实施范围。P09-F 现有 Integration 名称保留，Production Readiness & Release Validation 为待批准建议名；C02-03 仍为 Approved / Ready，本轮不开发。

状态：**Approved / Blocked by D1 + GD-02**。核对日期：2026-11-12。范围已获产品批准，前置依赖未满足；本轮不启动本阶段开发，不更改 Approved 合同。

## 编号与当前依赖

当前唯一阶段映射、五项历史范围的 **Superseded** 记录、旧 C04/C05 的逐项覆盖登记见 [阶段编号治理](implementation-plan.md)。C02-03 为 **Approved / Closed**（产品已确认，历史证据保留）；C02-04 为 **Approved / Blocked by D1 + GD-02**；C03 为 **Approved / Blocked by C02-04 + E1**。D1（Run Output Persistence）、E1（Review & Export Integration）、D2（Real AI Workflow Executor）仅为能力包标识，未创建正式 D/E 子阶段编号。

唯一批准顺序：C02-03 → D1 → C02-04 → E1 → C03 Fake 工程验收 → D2 → 真实 AI 生产验收。旧编号 Superseded 不代表其需求完成或取消；Studio 完整 v2 编辑、实时同步及未覆盖结果投影继续开放。本地已与 Notion 最新治理节核对，编号、依赖和六项决定一致；远端原始措辞与本轮正式表的归一化差异见 [来源核对记录](implementation-plan.md#notion-来源核对与仓库引用检查)。此前仅文档同步的状态已由本轮开发授权取代；实际进度见顶部实施记录与报告。

## 2026-11-12｜产品批准与实施基线

产品负责人已正式批准六项决定，取代下文对应的待批准建议：

1. 顺序：C02-03 → D1 → C02-04 → E1 → C03 Fake 工程验收 → D2 → 真实 AI 生产验收。
2. C02-03 以 Server v2 Runtime 为执行验收主体；Local 仅能力门禁，不新增 Runtime。
3. 只开放既有 Runtime 能证明幂等安全的重试；当前 Run/Node retry 未具备保障，保持禁用。响应丢失使用同键命令恢复。
4. D1 负责 Run Output 持久化；C02-04 负责 AssetVersion 创建与来源关联。本轮不实施二者、不创建正式版本；后续输出提交与下游版本时序须核对 Approved 契约，必要差异另提最小 ADR。
5. 采用事后审核，正式导出仅允许 Approved 资产版本；未审核结果可预览/临时下载，与正式导出隔离并继续受权限约束。业务实现属于 E1，本轮不改 Review/Export。
6. Fake 工程闭环与真实 AI 生产闭环分别验收；规划批准不授予付费调用权限。

以下提案正文保留为规划演进记录；与本节冲突的待批准建议以本节为准。Approved ADR / Graph Contract 原文保持。

## 阶段目标

将 Workflow 的持久化输出关联为现有 Asset / 不可变 AssetVersion，并在 Canvas 预览和追溯。资产服务继续拥有版本与素材事实，Canvas 只保存固定引用；结果已入库必须有可回读字节、元数据和正式版本记录。

## 当前能力基线

| 核对对象 | 已有能力 | 尚缺能力 / 证据 |
| --- | --- | --- |
| Workflow 输出 | Attempt 持久化 `PortValues = Record<string, Json>`；成功 Attempt 安全 outputs 由 nodes API 分角色返回 | 端口 validator 目前支持 text/boolean/json/asset-version 字符串，未实现 material.* 输出验证与正式媒体提交闭环；[Executor](../../../server/src/modules/workflow-runtime/executor.ts)、[State](../../../server/src/modules/workflow-runtime/state.ts) |
| Asset/AssetVersion | Local create/appendVersion/recovery；Server create/append、PG 持久化、Material 关联、revision 与收据 | 通用 Server 写路由只接受 manual/task 来源，不能直接传 workflow 来源；[AssetService](../../../src/services/asset/asset-service.ts)、[Router](../../../server/src/api/business-router.ts) |
| 来源追溯 | `ArtifactSource.workflowExecutionId` 已有；Execution 固定 workflowRevision/snapshot；NodeRun.outputRefs 为 string[]，TaskRun.artifactRefs 为结构化 refs | 没有独立 Provenance 系统可直接启用；需要打通输出端口/Attempt/版本/Invocation 操作链；[领域类型](../../../src/infrastructure/repository/domain.ts)、[Approved R1-05](asset-integration.md) |
| Material/Canvas | Local MaterialStorage/IDB；Server upload 生命周期、私有对象存储、PG metadata、授权下载；Canvas 固定 Asset/Version 引用与 revision 检查 | PG 与对象存储并非同一事务；Workflow 成功输出→素材→版本→Canvas 尚无完整协调器；[CanvasService](../../../src/services/canvas/canvas-service.ts)、[Storage](../../../server/src/modules/storage/provider.ts) |
| Review | Local open/decide/recover，关联 TaskRun/Workflow；Server 仅查询 | Local open 要求 TaskRun awaiting_approval、Workflow 节点 awaiting_review、目标在运行快照中；已成功 Run 的新输出不能直接套用；Server create/decision 501；[ReviewService](../../../src/services/review/review-service.ts) |
| Export | Local original/zip 构建、checksum、固定 sourceSnapshot 与恢复；Server 创建快照、读取记录 | Server generate/download 501；快照存在不代表可下载文件；[ExportService](../../../src/services/export/export-service.ts)、[Router](../../../server/src/api/business-router.ts) |

C02-02 已验收的连接、G02、权限投影和历史数据保持。P09-B Fake 当前只验证工程输出，未证明生成素材或 AssetVersion 已提交。

## In Scope

1. 根据固定 Execution、NodeRun、成功 Attempt 与端口读取可用结果；区分文本摘要、可资产化素材与已有 AssetVersion，拒绝把任意 JSON/URL 作为可信素材。
2. 接入已批准的输出持久化规则，复用 AssetService create/appendVersion、MaterialStorage 与 Journal；建立可校验的输出→版本映射。
3. 新 Asset 或追加版本由明确用户选择/已批准节点配置决定；目标 asset revision 冲突需重新选择或确认，不覆盖旧版本。已由 Executor 写入的版本直接关联，不再生成同字节重复版本。
4. 用 `ArtifactSource.workflowExecutionId`、TaskRun、NodeRun 输出 refs、操作收据与 Execution 固定 snapshot 追溯 Definition revision、参数/输入/模型版本；敏感参数仅授权详情按需查询，不复制到 Canvas 或公开 source。
5. 结果以新 Canvas 引用对象呈现，或明确替换指定对象的版本引用；保留布局与 Binding，其他 Canvas 不自动切版本；刷新可恢复，历史版本可预览。
6. 向 Review/Export 提供固定资产引用及可用性提示。Review 实际提交/决策、Server Export 生成/下载的完整行为依赖 P09-E，不能用按钮或快照假冒已接通。

## Out of Scope

新资产管理系统、真实模型 Executor/成本调用、任意 URL 下载/脚本执行；完整 Server Review/Export 引擎；隐式修改旧 AssetVersion/Run snapshot；新 Provenance 数据库；将 NodeRun.outputRefs 改成对象数组；自动删除历史素材、后台清理策略、跨项目复制。

## 前置依赖

- [C02-03](c02-03-canvas-workflow-execution-plan.md) 已由产品验收 Approved / Closed；原工程证据复用，不代表媒体/资产能力完成。
- **正式 Workflow Run Output Contract 是前置门槛。** 当前 `PortValues` 不是完整媒体合同。D1 输出持久化须先实现，D2 真实模型 Executor 后置；C02-04 消费其结果，不复制其 Provider/Storage 提交逻辑。既有 asset-version 输出至少须验证项目归属和真实版本存在，不能只接受非空字符串。
- 已批准 PC-04 将输出持久化与首次 AssetVersion 所有权分别分配给 D1/C02-04；详细输出规范仍待契约核对：端口/媒体类型、Execution/NodeRun/Attempt、固定版本/Material 标识、checksum、mock 标记、操作/收据身份、失败恢复；优先存于既有 executionPlan/output binding、Attempt 与 Journal，不增加冻结领域必填字段。任何 Approved 契约变更另提 ADR，本轮不批准字段结构或迁移。
- Review 对成功运行产物的“事后审核”与现有“运行中审批”不同。E1 按已批准事后审核政策确定适配方式，不能把终态 TaskRun/NodeRun 回退到审批态或改旧 snapshot（PC-05）。
- Local v2 输出生产仍受 PC-02 限制。Local 可独立验证正式资产服务与明确 Mock 持久化 fixture，但这不算 Local Canvas v2 执行闭环。

## 领域与 API 影响

复用 Asset/Version/Material/Canvas Repository 与 Service；通过已有服务边界增加“从已提交 Workflow 输出关联/保存资产”的受控命令。建议由服务端从可信 Execution/Attempt 派生来源与输出，不接受客户端伪造 workflowExecutionId、版本 ID、模型参数或 mock 状态。具体命令路径/DTO 待输出合同评审，本文件不另建平行 Asset API。

Server 通用 asset POST/version POST 的 manual/task allowlist 需要有审计的 Workflow 适配入口或受控扩展，不能去掉校验直接透传 source。若涉及新增持久化字段，先给兼容、校验、回滚方案并获得批准；不重写现有 SQL migration。

NodeRun.outputRefs 仍为版本 ID 字符串；端口及类型由正式 output binding 表达，TaskRun 使用既有 ArtifactRef。审计参数引用指向不可变 Execution snapshot；Invocation 只有实际调用时才存在，不为 Fake 伪造供应商记录。

## UI/UX 范围

结果面板展示预览、版本、保存/恢复状态和来源摘要；“保存为新资产”“添加为版本”“放入画布”按结果能力与权限渐进呈现。Mock/Fake 标签须延续到结果预览、资产详情与导出来源；不能因字节真实落盘就去掉测试来源。失败区分素材持久化、资产提交与画布关联，提供对应恢复操作，不让用户重新生成已成功产物。

保留 Industrial Creative、现有 shadcn/Radix 与自由画布；键盘可完成选择目标资产/版本/恢复，窄屏单面板，不增加重复标语。按 impeccable 评审焦点、长名称、无预览/损坏素材和安全错误状态。

## Local / Server 范围

Local 使用原 IDB/MaterialStorage/AssetService，测试素材显式 mock；Server 使用原 PG/私有对象存储与授权接口。两者共有版本不可变、同键去重、固定引用、恢复语义；不跨模式同步，不用 Local 写入代替 Server 成功。

现有 Server 通用资产路由将 MaterialRef.mock 固定为 false；在接受 Fake 素材前必须由受信任服务保留其真实测试来源，不能照用该路径洗掉 mock 标记。未完成这项适配时，Server Fake JSON 仅可展示摘要，不得宣称资产化已验收。生产 mock 能力是否开放不在本提案，Fake 仍限隔离测试装配。

## 权限与安全要求

Owner/Editor 经 asset.write/canvas.write 才能提交；Admin/Viewer 仅按 asset.read/storage policy 查看版本，不能读取原 Prompt/config/Invocation。每次恢复、重放、下载都检查当前角色、项目、父子关联和源 Attempt；不得把同名素材、未知版本、跨项目 Material 或过期签名 URL 当权威引用。结果查询、source、日志与导出 manifest 都遵循 G01/ADR-05 投影。

## 数据一致性与失败恢复

当前批准分工：D1 持久化 Run Output、必要素材字节/checksum、输出身份与恢复收据；C02-04 消费可信输出，复用既有 Asset Service 首次创建或追加 AssetVersion、关联 Provenance，再保存 Canvas 固定引用。D1 不因落盘而宣称创建了正式版本，C02-04 不重复执行 Provider 或重新生成成功输出。只在版本提交完成后向 Review/Export 提供正式资产引用，不补写历史 Attempt/Run snapshot。

历史方案（Superseded，仅保留演进）：原 PC-04 曾建议 D Executor 先提交 Material、AssetVersion、输出绑定和收据，C02-04 仅消费版本。此所有权建议已由“D1 输出持久化 / C02-04 首次版本创建”取代。具体媒体节点成功、下游 asset-version 引用与首次建版本的时序仍须对照 Approved 资产契约审查；若存在冲突，报告并等待最小契约调整，不直接改契约或隐式延后冻结的成功条件。文本/JSON 显式另存的首版范围与详细输出 DTO 仍待输出合同审查，不把它默认为已批准新功能。

同一 Execution/NodeRun/Attempt/端口/目标动作重试复用持久操作和收据；同键不同目标拒绝。素材成功后资产失败、资产成功后响应丢失、refs 或 Canvas 失败均保留成果并恢复未完成步骤，不重调模型、不重复创建版本。权限撤回立即停止后续写入；outcome_unknown 阻止再次生成。多个事务使用既有 Journal/Receipt 恢复，不声称跨存储原子或外部 exactly-once。仅清理经确认无引用且无恢复任务的临时测试对象，不删除用户历史。

## 测试矩阵

| ID | 场景 | 必须断言 / 证据（待实施） |
| --- | --- | --- |
| AS-01 | 成功输出筛选 | 只消费指定成功 Attempt；失败/未知/伪造端口、跨项目版本、任意 URL 拒绝；Service + PG |
| AS-02 | 新资产/追加/已有版本 | 新版本不可变；parent/current 指针正确；旧版 hash 不变；已持久化版本不重复创建；Local + Server |
| AS-03 | 字节持久化 | IDB/对象存储回读 checksum/media/size 匹配；刷新后可用；不以 blob URL/内存结果冒充入库 |
| AS-04 | Provenance | Definition revision、Execution、NodeRun/Attempt、版本、TaskRun 与真实存在的 Invocation 可追溯；mock 标记保留；不泄漏敏感参数 |
| AS-05 | 并发/幂等 | 同键单一资产版本与 Canvas 引用；不同载荷冲突；资产/Canvas revision 冲突保留用户修改；PG 并发 + Local 锁 |
| AS-06 | 故障恢复 | Material/版本/输出关联/Canvas/收据各阶段失败及响应丢失恢复；不重复模型调用、不重复版本；引用保护 |
| AS-07 | 权限/隔离 | 四角色、成员撤销、跨项目/跨模式/迟到响应、下载与 source 旁路；HTTP + Chrome |
| AS-08 | Review/Export 交接 | 固定版本传递；未开放能力正确门禁；实际审核/二进制交付列为 E 依赖，不标通过 |
| AS-09 | UI | 预览/历史/新资产/追加/画布恢复/键盘/窄屏；Chrome 使用正式持久化链路 |

## Chrome 验收要求

真实 UI 完成结果选择、持久化、追加版本、历史预览、画布关联、刷新和失败恢复；核对 API 与存储中的同一版本 ID/checksum。使用隔离测试 profile/项目，小型合成字节，不调用真实模型。记录 Local 独立资产验证与 Server Fake 结果链路各自范围，不混写成双模式真实生成。未开放 Review/Export 按不可用路径验收；待 E 完成后在 C03 验证真实交接。

## 完成标准

PC-04 输出合同及来源/Mock 规则获批并实现，AS-01～09 有证据；正式素材/版本/来源/Canvas 引用可持久恢复；无重复版本、跨项目泄漏和历史改写。执行 [总验收矩阵](acceptance-matrix.md) 的连续两轮完整回归与独立 Chrome 检查。C02-04 可验收到“结果资产化及交接接口”，不能宣称 Server Review/Export 或真实 AI 生产已完成。

## 风险与待决策事项

PC-01/04/05 方向已批准：D1 在前、本阶段首次建版本、E1 事后审核与 Approved 正式导出。待实施前审查的是详细输出合同、多输出去重身份及审核命令适配；不是重复审批既定方向。若要求本阶段真实审核并下载，则必须等 P09-E 已实现，不把 E 重命名塞进 C02-04。

## 治理收敛对本阶段的影响（Draft）

D1 建议按输出持久化能力门禁交付，DP-01～08 的可信读取/字节校验/来源/幂等/恢复及 GD-02 提交时序须先审定并有证据；门禁通过后才可申请解除 Blocked。本阶段继续拥有首次 AssetVersion 与 Provenance/Canvas 关联，不将其下放 D1。门禁不是正式 P09-D1 阶段；具体草案与阻断见治理记录。详见 [治理收敛记录](governance-convergence.md)。本轮阶段状态不变，无新增实施或验收结果。

## D1 / GD-02 进入条件补充（Draft / Pending Review）

前置审查材料现已形成：[D1 技术设计](d1-run-output-persistence-design.md)、[GD-02 时序契约](gd-02-output-commit-contract-draft.md)。进入开发前需：OD-01～06/必要扩展审定；D1 实施及 DP-01～08 适用项/两轮回归证据；输出读取、引用保护及安全去重 handle 真实可用；Fake 来源与 Workflow source 的 Server 兼容路径明确。仅完成草案不满足这些条件。

推荐本阶段复用显式 save-asset 语义，版本与其输出发布优先同短 PG 事务；事后显式另存使用独立 promotion receipt，不改历史 succeeded Run/Attempt。该细节尚待 GD-02 审查，当前仍 **Approved / Blocked by D1 + GD-02**。E1 的事后审核和正式导出仍后置，D1 不代建 AssetVersion。
