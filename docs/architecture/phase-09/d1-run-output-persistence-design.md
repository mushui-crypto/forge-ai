# D1｜Run Output Persistence 技术设计

## 2026-11-13 产品批准媒体 GET 请求级授权

D1 媒体内容 GET 按每请求检查 Session、活跃用户、项目成员权限和已提交来源。HTTP 路径以 PostgreSQL 共享行锁与更新串行化，在对象 I/O 前提交授权读事务。已授权请求可完成，撤权后授权检查拒绝。读取使用服务端来源和可信长度、SHA-256，全量校验完成后才构建 no-store JSON 响应。适用范围为媒体内容 GET。

批准来源为产品负责人本轮指令《P09-C02-04B B1 门禁修订与最终缺口补证》。原条款、历史结论及证据保留在下文。见 [契约修订与最终门禁复审](c02-04b-b1-final-gate-2026-11-13.md)。


> **OD-03 修订（2026-11-13，产品负责人批准）**：仅 C02-04B 独立 PNG/JPEG Worker。监管接受并开始执行启动请求时，以单调时钟固定绝对截止。启动、读取、结构/CRC、完整像素与元数据检查共用 30 秒。到期禁止成功并立即整组终止。清理同时受终止后 2 秒和请求起算 32 秒上限约束，仅用于回收与确认。超窗锁定执行名额和隔离环境，记录安全事件，人工处理。超时、取消、异常退出均不可成功。实际越界样本判失败。下文旧数值保留为历史或独立 Worker 范围外的 D1 约束。


## 2026-11-13｜D1 验收阻断修复候选

当前状态：**Implementation Complete / Acceptance Blocked**。本轮完成安全修复及部分补证，不自行批准 D1。下方较早的 Pending Product Acceptance、绿色回归和 Planned / Not Run 均为历史检查点；本版本以 [修复记录](d1-fix-verification.md)、[当前机器证据](d1-evidence/regression-results.json) 为准。

当前 Worker 在 macOS；没有可验证的原生解码内存硬隔离，媒体保持关闭。Linux cgroup v2 分支已加入能力门禁，但尚未在目标部署完成峰值、OOM、监控故障与超时资格验证。DP-02 / 媒体 DP-04 仍 Blocked，两轮完整回归 Not Run；旧版本的两轮通过归档为 [修复前记录](d1-evidence/regression-before-fixes.json)，不能沿用。

C02-04、E1、D2 未启动；Approved ADR、Graph Contract、SQL019 未修改。没有提交、推送或合并。

产品已授权本设计的 D1 实施范围，配额暂定 500 MiB/Run、5 GiB/Project，七天仅无引用 staging/orphan；允许 recovery_blocked 映射和版本化 Snapshot additive 扩展。实际实现/验证与差异见 [D1 实施记录](d1-implementation.md)。以下 Draft 状态保留为设计审查时的记录，不等于 D1 已验收。

日期：2026-11-12。状态：**Draft / Pending Product Approval**。D1 是能力包及 C02-04 前置门禁，不是新的正式阶段。本文件只提出设计、接口及验收方案，未实施、未迁移、未执行功能验收；GD-02 时序见 [配套草案](gd-02-output-commit-contract-draft.md)。

## 1. 来源、范围与当前结论

产品已确认 C02-03 **Approved / Closed**。本轮只读核对 Notion 正式路线图（页面最后编辑时间 2026-11-12T11:35:57.133Z；页面 verification 为 unverified），最新关闭记录与用户本轮指令一致；关闭依据为既有实施报告，并非本轮重新测试。Notion 由 ChatGPT 维护，本轮没有写入。

批准链继续为 C02-03 → D1（含 GD-02 审查）→ C02-04 → E1 → C03 Fake 工程验收 → D2 → 独立真实 AI 生产验收。C02-04 仍为 **Approved / Blocked by D1 + GD-02**，设计交付不解除阻断。

现有 Fake JSON 并非只有前端内存结果：成功 Attempt 的 JSON 与 NodeRun 状态已经在同一 PostgreSQL 事务中持久化。缺口是稳定输出身份、媒体端口值、字节暂存与恢复、可信读取和引用保护。D1 在现有 Runtime、Attempt、Storage 和 Journal 边界上补齐这些能力，不复制执行状态，不创建 AssetVersion，不接入真实模型，不实现 Review/Export。

## 2. 实际实现核对

代码链接指向本轮工作区现状；行号为核对定位提示，后续代码变化以符号为准。已有能力不等于 Workflow 集成已完成。

| 核对项 | 实际代码位置 | 当前能力及缺口 |
| --- | --- | --- |
| Runtime、Worker 与固定图 | [scheduler.ts](../../../server/src/modules/workflow-runtime/scheduler.ts)，WorkflowScheduler.schedule，63–99、107–121 行；[persistence.ts](../../../server/src/modules/workflow-runtime/persistence.ts) | 固定 snapshot/manifest、DAG 有界并发、现有 Workflow job；Data 取成功 Attempt，Dependency 仅顺序，Reference 不调度。不读取 Canvas 重建图；没有输出持久化适配层 |
| NodeRun/Attempt 提交 | [state.ts](../../../server/src/modules/workflow-runtime/state.ts)，begin/commit，72–101 行；[019 SQL](../../../server/src/persistence/migrations/019_workflow_node_attempts.sql) | dispatch intent、Attempt 与 fencing 已有；成功 outputs、NodeRun、Execution/TaskRun 同 PG 事务。terminal Attempt 不可改；outcome_unknown 也不可改；没有媒体提交检查点 |
| 恢复与租约 | [state.ts](../../../server/src/modules/workflow-runtime/state.ts)，recoverWorkflowCheckpoint，45–55 行、lock 60–63 行；[persistence.ts](../../../server/src/modules/workflow-runtime/persistence.ts)，claim/renew/recoverExpired | 未解决 running Attempt 过期后标 outcome_unknown 并暂停；旧 Worker 拒绝提交。当前不能识别已暂存媒体并完成本地提交，也不能拿新 token 直接调用旧 attempt 的 commit |
| v2 端口和生产节点 | [domain.ts](../../../src/infrastructure/repository/domain.ts)，WorkflowDataType/WorkflowPort；[workflow-node-registry.ts](../../../src/infrastructure/repository/workflow-node-registry.ts)，45–61 行 | 定义有 material.image/video/audio/model3d、asset-version 等端口；已有 output.save-asset@1（image→asset-version）。九个内置生产节点都不可执行；定义支持不等于 Runtime 值支持 |
| Executor 与 Fake | [executor.ts](../../../server/src/modules/workflow-runtime/executor.ts)，PortValues/validatePortValues/createFakeNodeExecutor，10–69 行 | 返回 JSON PortValues；支持 text/boolean/json/非空 asset-version 字符串；material.* 和 any 当前拒绝。资产字符串未在该 validator 验证项目/版本存在。Fake 仅测试装配，无真实模型/媒体能力 |
| 既有输出查询 | [workflow-runtime/api.ts](../../../server/src/modules/workflow-runtime/api.ts)，nodes，109–122 行 | Owner/Editor 已能读取成功 Attempt 的安全检查后 JSON；Admin/Viewer 不返回 payload。没有稳定 outputId、媒体内容下载或 batch 查询，不重复另建现有节点状态接口 |
| 校验与安全 | 同上 safeNodeValue，18–32 行 | 有深度 32、有限数字和危险字符串/字段检查；不是完整脱敏、JSON Schema、媒体解码或字节配额。不可把任意 JSON 自动安全投影给 Admin/Viewer |
| PG 事务/Repository | [postgres.ts](../../../server/src/persistence/postgres.ts)，withTransaction、transaction、journal；[domain-repositories.ts](../../../server/src/persistence/domain-repositories.ts)，saveExecution，260–304 行 | tx-bound repos 可组合；快照/终态不可改、CAS、command receipt 已有。没有 Workflow 输出槽位表/专用收据及服务读口 |
| 文件存储 | [provider.ts](../../../server/src/modules/storage/provider.ts)，inspect/putObject/promote，48–64 行 | 私有对象接口、完整 GET 计算 SHA-256/大小、PUT IfNoneMatch:*。promote CopyObject 当前没有目标 create-only 保护；无 PG+对象存储全局事务或已证实的版本保留保障；inspect 仅返回 hash/大小/头部，接口尚无供 Executor 消费完整字节的受控 reader |
| 生成素材与孤儿 | [storage/service.ts](../../../server/src/modules/storage/service.ts)，saveGenerated/markGeneratedCommitted，75–90 行；[013 SQL](../../../server/src/persistence/migrations/013_agent_asset_invariants.sql) | 写 orphan marker、PUT/GET 校验、metadata/agent_run 引用；每次随机 Material ID/key，无 Workflow operation 去重，不能直接反复调用。现有 Agent 调用路径不代表 Workflow 已实现 |
| 上传、删除、下载 | 同上 completeUpload、get/signedUrl、beginDelete、linkVersion，100–171 行；[009 SQL](../../../server/src/persistence/migrations/009_object_storage.sql)、[010 SQL](../../../server/src/persistence/migrations/010_storage_recovery.sql) | 有稳定 final key 上传恢复、删除任务和版本关联；读签名 URL 不重新证明字节存在。无 Workflow 输出保护根；无通用孤儿自动协调器。sniff 主要检查签名/头部，不是完整媒体解码 |
| 引用/操作日志 | [001 SQL](../../../server/src/persistence/migrations/001_initial.sql)，material_references/operation_journal/command_receipts；[operation-journal.ts](../../../src/infrastructure/repository/operation-journal.ts) | 可复用日志/收据模式；material_references.owner_type 是 text，无 Workflow 语义校验。新 owner 仍需服务层关联校验、同项目约束和删除锁协调，不能只插字符串 |
| AssetVersion | [domain.ts](../../../src/infrastructure/repository/domain.ts)，AssetVersion/ArtifactSource；[asset-service.ts](../../../src/services/asset/asset-service.ts)；[013 SQL](../../../server/src/persistence/migrations/013_agent_asset_invariants.sql)、[015 SQL](../../../server/src/persistence/migrations/015_asset_version_tombstone_delete.sql) | 不可变 Version、Local 原子 receipt/pin、Server insert/CAS 与 tombstone 保护已有；ArtifactSource 已有 workflowExecutionId，无需重造字段；NodeRun.outputRefs 是版本 ID string[]，不能塞 Material/output ID |
| Server 资产 API | [business-router.ts](../../../server/src/api/business-router.ts)，163–214 行；[server-mode/service.ts](../../../server/src/modules/server-mode/service.ts)，createAsset/appendAssetVersion | create/append、linkVersion、receipt 在 write 事务中组合；source 仅 manual/task，Material DTO 为 mock:false。Workflow 权威来源、输出槽位去重和 Fake 媒体来源还未接入，不能将其描述为已支持 Workflow 产物 |
| Provenance/Invocation | [asset-integration.md](asset-integration.md)，R1-04/05；[agent-runtime/tool-registry.ts](../../../server/src/modules/agent-runtime/tool-registry.ts)、[runner.ts](../../../server/src/modules/agent-runtime/runner.ts) | 已有 source、Agent invocation/生成素材路径；Workflow Fake 不产生真实模型 Invocation。缺 Workflow output→attempt→固定 revision 的可信解析和版本关联 |
| Review | [review-service.ts](../../../src/services/review/review-service.ts)，open，27–44 行；[business-router.ts](../../../server/src/api/business-router.ts)，342–345 行 | Shared/Local 有审核操作；关联运行需活动/awaiting_review 等条件。Server 创建/决策返回不可用；事后审核 succeeded Workflow 尚非现成能力，留 E1 |
| Export | [export-service.ts](../../../src/services/export/export-service.ts)，create/generate；[business-router.ts](../../../server/src/api/business-router.ts)，346–359 行 | Local 文件/ZIP/checksum 能力已有；Server 可建固定来源记录，但 generate/download 不可用。Approved 正式导出规则还需 E1 集成，不属于 D1 |

## 3. OD-02：输出身份、动态 manifest 与兼容读取

以下是待审 DTO/持久化模型，不是已经存在的新领域字段。所有来源由服务从 Execution snapshot、NodeRun、Attempt 和固定 manifest 派生，不接受客户端自报 project/Revision/Invocation 作为事实。

| 模型 | 建议字段/键 | 权威与不变量 |
| --- | --- | --- |
| NodeOutputBatch | batchId、projectId、executionId、nodeRunId、attempt、operationId、definitionId/revision、snapshotDigest、manifestDigest、inputDigest、outputContractVersion、batchDigest | `batchId` 为服务端 UUID，全局 UNIQUE；`operationId` 1:0..1 batch，且 UNIQUE(projectId,nodeRunId,attempt)。一个 Attempt 至多一个成功 batch；多端口整体发布。JSON 值仍仅存 Attempt.outputs，不另复制正文 |
| OutputSlot | outputId、batchId、portId、itemIndex、dataType、valueDigest、schemaDigest；inline 时定位 Attempt/port；media 时 materialId、sha256、byteLength、MIME | `outputId` 为服务端 UUID，全局 UNIQUE；UNIQUE(batchId,portId,itemIndex) 与 UNIQUE(projectId,nodeRunId,attempt,portId,itemIndex)。类型来自固定端口；同槽同摘要返回原结果，异摘要冲突 |
| OutputOperation | operationId、projectId、executionId、nodeRunId、attempt、原始 attempt token、当前 job lease owner/token、immutable intent/hash、manifest 状态、阶段、timestamps、安全错误码、receipt | `operationId` 在 dispatch 事务由服务端分配，全局 UNIQUE，且 UNIQUE(projectId,nodeRunId,attempt)；它是 Attempt 输出提交操作，不是外部调用 ID。原始 token 永不改，当前 lease 只授予恢复提交 |
| RunOutputManifest（查询投影） | executionId、definitionId/revision、committed batches/slots、安全摘要、可用性、cursor | 来自成功 Attempt+committed batch 联查，不建立另一套 RunOutput 状态。全部已提交端口可列出，首版不擅自发明“最终输出节点”规则 |
| OutputAvailability（独立观测） | outputId、checkedAt、available/missing/corrupt/unverified、原因码 | 与不可变输出事实分离；丢文件不回写历史成功为失败。可用性影响后续读取/dispatch，不能靠历史 verifiedAt 永久认定存在 |

身份来源固定为：`Attempt(projectId,nodeRunId,attempt)` → 唯一 `operationId` → 可选唯一 `batchId` → 多个唯一 `outputId`。这些 ID 只由服务从固定 Execution snapshot、NodeRun 和 Attempt 派生/分配；Executor、浏览器和恢复操作者均不能自报或换号。幂等比较使用 `operationId + intentDigest`、`batchId + batchDigest`、`outputId + valueDigest`：同 ID 同摘要返回原收据，同 ID 异摘要返回 `OUTPUT_CONFLICT`，不得新分配 ID 掩盖冲突。外部供应商 request ID 仅是证据字段，不替代 operationId。

运行内三类值分别处理：text/boolean/json 保留现有 inline 值；媒体 PortValue 为仅含 `{kind:"material", outputId, materialId, sha256}` 的版本化引用，MIME/大小从权威 slot 取；asset-version 保留固定 Version ID 字符串，并由服务解析验证 Asset、Version、Material 同项目且可用。any 暂不启用；不允许内联 bytes、data/blob URL、任意远端 URL 或对象存储 key。多值端口按稳定 itemIndex 保存，不能把一个数组值误拆为多个输出槽；manifest.multiple 决定是否拆槽。

### 动态多输出 manifest 冻结

固定 Definition 决定端口集合、类型、required 与 multiple；动态节点只允许 item 数量和 item 内容在执行后确定。Worker 得到完整候选结果后，先在一个短 PG 事务内：锁 operation；校验端口精确集合和所有 item；按 `(portId,itemIndex)` 排序；一次性写入 `manifestDigest`、item 数量、全部 outputId、摘要/大小及预分配 Material/key；CAS `manifest_state: open → frozen`。冻结前任何 slot 不可供 PUT 之外的消费者使用；冻结后不得增删、重排或换 ID。相同 manifestDigest 的重试返回原 manifest，异摘要冲突。任一端口无法完整冻结时整个 batch 不进入 Staged。

跨 Worker 恢复只读取 frozen manifest；新 Worker 不依据 Executor 响应重新枚举输出，也不重新分配 outputId/Material/key。若响应已返回但完整 manifest 尚未持久化即崩溃，证据不足，按未知外部结果处理。只有 inline 暂存正文或所有媒体稳定对象均能按 frozen manifest 完整重读时，才属于可恢复的已知完整结果。

NodeRun.outputRefs 继续仅放正式 Version ID；普通 JSON/媒体没有版本时保持空数组。TaskRun.artifactRefs 不新增 workflow_output 类型；Canvas 从安全输出查询展示，不伪装 asset_version。跨 Workflow 分享仍固定 AssetVersion，禁止直接拿另一个 Run 的 material output 作跨图输入。

历史成功 JSON 无 batch：兼容 reader 先查 committed batch；不存在时，仅对 `state=succeeded` 的旧 Attempt 按端口生成进程内 `legacy:<executionId>:<nodeRunId>:<attempt>:<portId>` 只读定位，不落库、不回填历史 Attempt，也不对外承诺为 UUID。无 staging 证据的历史媒体不作成功迁移。旧节点查询继续读 Attempt.outputs，因此新 Writer 必须同步写 Attempt inline 正文；新媒体/动态 manifest 仅由新 Reader 返回，旧 Reader 遇到相应 `outputContractVersion` 必须明确 `OUTPUT_SCHEMA_UNSUPPORTED`，不得丢字段或只显示部分 batch。部署顺序为新 Reader/validator → capability gate → 新 Writer；回滚先关闭新写入并保留新表、对象和 Reader。

### 持久化约束与兼容部署建议

候选追加结构为 workflow_output_batches、workflow_output_slots 及 workflow_output_operations；名称待审，Operation 必须引用现有 journal 身份及 receipt，而不是另建命令队列。除上述 UNIQUE 外，batch 必须 FK operation，slot 必须 FK batch；operation 的 `(projectId,executionId,nodeRunId,attempt,originalAttemptToken)` 必须与原 Attempt 同行匹配。所有 Node/Attempt/Execution 关联必须证明属于同一项目和同一 Run，不能用两个互不关联的 FK 假装证明 Node 属于该 Execution。若需要复合唯一索引/FK，只能在批准后的追加迁移中补充。

发布 receipt、batch/slot 及 Attempt 的状态用同一 PG 事务；表约束保证 committed 记录具备摘要、端口与来源、媒体 metadata 引用，已发布 payload/身份不可改；可变恢复阶段单独存 operation，availability 单独观察。输出检索按 project+execution、nodeRun+attempt 建索引，使用有上限的分页，不能在每个列表请求加载全部 JSON/文件。

先部署兼容 reader/validator，再以 capability gate 启用新 writer；旧 Writer 遇新输出合同必须拒绝而非丢字段。回滚先关闭新运行/媒体写入并 drain/隔离在途 operation，保留新表/对象/引用与新 reader 读取历史，不回滚删除数据或把旧二进制直接接到新格式上；无法兼容读取时仅关闭相关能力，不能修改旧快照补救。具体迁移与回滚脚本属于后续批准实施，本轮未创建。

## 4. OD-03：首版类型、媒体安全与配额门禁

JSON 正文留 PG jsonb，提交前按固定 schema 验证并计算规范化摘要；建议规范为版本化的确定性 JSON 编码（对象键排序、数组保序、有限数字、UTF-8），算法须有跨进程向量测试。不能用 PG JSON 文本默认排序或普通 JSON.stringify 的偶然顺序作为长期摘要合同。text 不作静默归一化，不隐式类型转换。

媒体使用现有私有对象存储及 Material metadata。优先将 create-only 写入的预分配对象 key 作为最终 key，用 PG 的发布可见性代替必须 CopyObject 的“重命名”；key 存入 durable intent 后才 PUT。已有 upload promote 保持原行为，新 Workflow 写入不能假设它不可覆盖。相同 key 已存在必须完整回读比对摘要/大小，不能覆盖；不做跨项目物理去重。精确字节重复无需重新 PUT，重试仅恢复已知提交，不重跑 Executor。

首版执行白名单固定为 `json@1`、`text@1`、`boolean@1`、`material.image@1` 的 PNG/JPEG；video/audio/model3d/any 保留定义可读但执行 capability 拒绝。边界建议作为 OD-03 一并批准：每 inline 槽 UTF-8 1 MiB、每节点 inline 总量 4 MiB、最多 64 个展开输出槽；单图最大 50 MiB、宽/高各不超过 16,384 px、总像素不超过 40,000,000；单图解码峰值预算 256 MiB、单节点同时解码预算 512 MiB、单图解码与结构校验墙钟超时 10 秒。实现必须使用可中止、受内存约束的解码器并限制并发；仅解析 header 不能视为完整解码。超限、超时、炸弹式压缩、截断、尾随异常或尺寸乘法溢出均拒绝整个 batch，不截断、不降采样后冒充原输出。

项目级和 Run 级媒体配额是 capability gate，不是告警。部署必须显式配置 `maxCommittedMediaBytesPerProject`、`maxStagedMediaBytesPerProject`、`maxOutputBytesPerRun` 和 `maxConcurrentDecodes`（配置名为合同语义，实际载体后续实现决定），并保证均不高于上面的硬上限派生约束；任一缺失、无效或无法原子核算时，媒体写 capability 为 disabled，JSON/Text/Boolean 可继续。配额在 intent/freeze 预留、Output Commit 确认、Retained/Cleanup 后释放；并发 Worker 通过 PG 计数/CAS，不能靠进程内计数。policyVersion 固定到 operation/batch，配置变化不重新解释已提交输出。具体项目/Run 容量数值仍需产品结合成本确认，未确认前媒体保持关闭。

校验包括端口精确集合/required/multiple、固定 dataType/schema digest、媒体白名单、实际回读 SHA-256/大小、声明 MIME 与文件签名、完整 PNG/JPEG 解码、宽高/像素/资源预算与超时。现有 `sniff` 仅能作前置签名检查，不足以通过 DP-02。

不从 Executor 提供的 URL直接抓取文件；若以后需要远程拉取，必须单独设计受控下载、SSRF/大小/重定向边界。输出敏感数据先走结构化 allowlist 安全投影；完整 payload 仅经既有独立字段权限。错误和日志不写原输出、凭据或带签名 URL。

## 5. OD-04 恢复摘要与 OD-06 生命周期

1. 执行前在现有 Node dispatch 事务绑定 operation、输出合同及预期端口；动态多个 item 在第一次持久暂存时原子冻结完整 manifest。任何对象写入前，其稳定 key/Material ID、预期摘要和 byteLength 必须已有 durable intent。预先无法知道内容摘要时先存 dispatch intent，拿到 bytes 后持久化 manifest 再 PUT；这段响应至 manifest 的崩溃窗口只能判未知，不能假称可恢复。
2. 外部执行在事务外；已知成功响应尽快持久化可恢复 payload/manifest。纯 JSON 可直接走原子 commit，无需存两份正文；若需跨崩溃恢复，未发布 payload 只能存在明确的 staging journal，发布后删除重复正文并保留 hash/receipt。该暂存内容同样需要字段权限和容量限制。
3. 通过窄 Storage port 写稳定对象、完整 GET 校验，再准备 metadata。manifest/hash 本身不是媒体字节的可恢复副本；只有稳定私有 key 实际存在同一字节（或其他已经批准的持久副本）才标记 Staged，首次 PUT 前丢失 bytes 不自动恢复生成。不要在长时间持有 job/Execution 行锁时做网络 PUT/GET；提交时再确认 pin/存储状态，避免删除竞态。具体锁顺序见 GD-02。
4. 短 PG 事务发布完整 batch、metadata/material references、Attempt.outputs/成功状态、NodeRun/Execution/TaskRun 与 receipt/event。任何必需槽失败整体回滚。此时才是 Output Commit。资产节点另受 GD-02 的版本门槛约束。
5. 所有正式读取只返回 committed batch 且对应成功 Attempt；运行内 Data resolver 必须验证 media 可用性及类型。未提交 staging 仅恢复服务可读，不供下游或下载。读失败不得拿 latest Revision 或前端缓存顶替。
6. Workflow 归档、取消或失败不自动清理已提交输出。新增 workflow_output 引用根保护 Material，沿用版本/固定输入/导出/tombstone 根。未完成 operation、未知结果、在途消费者同样阻止清理。
7. 7 天只适用于“未 committed、无任何引用根、无未决/unknown/recovery-blocked operation”的 staging 或孤儿对象，自最后一次权威操作时间起算；不适用于 committed output、AssetVersion、固定输入、导出、tombstone 或审计证据。候选进入 cleanup 前及实际删除前都必须在 Material 行锁下重查引用根：workflow committed output、冻结 Run 输入、AssetVersion、Canvas/Export/tombstone、未完成 promotion、unknown operation 与在途 consumer。任一根存在即撤销/暂停 deletion job。
8. `deletion_pending` 是 pin/publish 的硬冲突：删除先取得 Material 锁则新引用失败并重新暂存；publish/pin 先取得锁并提交引用则删除失败。未知操作永远保护其预分配 key/Material，直到人工对账明确解除。已提交输出不受 7 天规则影响，其留存仅随项目删除/合规策略另行批准；D1 不自动删除、缩短或把“对象暂时不可用”当成无引用。

读取可用性无法对外部存储提供永久保证。下游每次执行前由服务重新确认对象存在、大小和 checksum（首版全量 GET），不要把 signedUrl 发放当作验证。获取后发生存储丢失仍可能导致执行失败/未知，必须记录并阻断后续副作用；长期复制、版本保护和健康巡检属于运行保障设计，不能声称 D1 能保证文件永不丢失。

OD-04 的恢复不新增 Runtime：过期 lease 仍由现有 `recoverExpired` 入口处理，但必须在把 running Attempt 写为 `outcome_unknown` 前调用恢复分流。分流同时校验原始 Attempt token 和新取得的当前 Job lease/fencing；完整协议、CAS、双 Worker、取消竞争与运维阻断见 [GD-02 第 4～6 节](gd-02-output-commit-contract-draft.md)。D1 实施不得修改 SQL019、不得把 terminal Attempt 改回 running，也不得为恢复创建新 Attempt 或再次调用 Executor。

## 6. Service、Repository 与 API 建议

均为候选接口，不是现有可调用路径。复用现有 Workflow authorization/session、Runtime 和 Storage；不增加 output worker/第二调度系统。

| 层 | 建议 | 限制 |
| --- | --- | --- |
| Executor adapter | 将纯 outputs 返回扩展为版本化已知结果/暂存描述，提供 durable-success 证据能力声明 | 现有 Fake JSON 兼容；不启用生产节点；D2 外部回执另行审查；旧 adapter 不声称媒体恢复能力 |
| WorkflowOutputRepository | prepareIntent、recordStaging、publishBatch(tx)、findBySlot、readCommitted、inspectRecovery | project 复合 FK/唯一键、内容 CAS、原始 attempt token 不可改；publish 使用现有 job 锁和同一 tx-bound repos |
| Storage port | putPrepared/verifyPrepared/pinCommitted/readCommittedMaterial，以预分配 identity 调用现有 provider | 不直接重复 saveGenerated；复用 S3 adapter 追加有大小限制、校验摘要的内部字节流 reader，不把 signed URL 当可信输入；不新建存储引擎；网络 I/O 不嵌入锁事务 |
| 输出查询 | 候选 GET /api/v1/projects/:projectId/workflows/executions/:executionId/outputs；GET .../outputs/:outputId | 复用既有 workflows/executions 路由前缀，新增 outputs 子资源，支持 cursor/limit 上限；列表为安全摘要，完整值独立字段权限；不能凭 outputId 脱离 project/run 校验 |
| 输出内容访问 | 候选 GET .../outputs/:outputId/content（inline）或 /download（媒体短期链接） | 先授权、确认 committed/可用，私有缓存；不返回 staging key；媒体沿既有 storage 权限并叠加 output 归属 |
| 恢复服务 | 内部 recoverKnownOutput(operationId,currentLease) | 只恢复已知本地提交，没有对浏览器开放“force succeed/replay”；不得授权任意 source/hash |
| C02-04 seam | trusted committed output handle + immutable lineage + semantic promotion key | D1 只提供读/保持引用/同事务发布原语；不创建版本或调用资产 API。promotion receipt 属 C02-04 |

### OD-05：Simulation/Fake 来源最小兼容

来源链固定为 `OutputSlot(simulation=true, operation/attempt/revision)` → `MaterialRef(mock=true)` → `AssetVersion.source={kind:'workflow',workflowExecutionId}`，promotion receipt 继续保存 outputId、nodeRunId、attempt、port/item、definition revision 与 simulation 标记。没有真实模型调用时不得生成 ModelInvocation/model/usage。

现有冻结 `MaterialRef` 已有 `mock:boolean`（[material-storage.ts](../../../src/infrastructure/material/material-storage.ts) 12–16 行），`ArtifactSource` 已支持 `kind:'workflow'` 与 `workflowExecutionId`（[domain.ts](../../../src/infrastructure/repository/domain.ts) 4、12 行），因此最小兼容方案不改变二者形状：只需将 Server `ServerMaterial.mock:false` 与 Asset Service 输入的 `mock:false` 放宽为 boolean，并在受信 output handle 上强制逐跳相等；Server 资产路由从当前 manual/task allowlist 增加由服务端解析的 workflow source，浏览器不得自报 lineage。更细的端口/Attempt 来源留在 promotion receipt/output ledger，不塞入冻结 AssetVersion 必填字段。

该最小方案属于 Server DTO/validator 和新服务能力的兼容扩展，本草案未发现必须修改 Approved ADR 的理由。若产品要求把 outputId/nodeRunId/attempt/simulation 新增为 AssetVersion/MaterialRef 的冻结必填字段，或允许 `mock=false` 覆盖 simulation，则构成 ADR/Graph 差异，必须单独提案并等待批准。

建议错误码分开表达 OUTPUT_NOT_COMMITTED、OUTPUT_UNAVAILABLE、OUTPUT_CONFLICT、OUTPUT_SCHEMA_UNSUPPORTED、RECOVERY_REQUIRED；映射现有 Result/API error 标准后再定名。无权限/跨项目按既有拒绝与资源隐藏规则，不能通过细分错误泄漏对象存在。

权限沿用 [R1-05](asset-integration.md)：Owner/Editor 运行命令和完整敏感字段经权限检查；Admin/Viewer 仅安全投影，不因是 Admin 自动授予执行/恢复权限。每次读取/下载/提交恢复重新校验用户活跃与项目授权；撤权后不得继续产生新副作用。已得到的字节可进入隔离保留以便审计，不向已撤权者发布或让下游继续。签名 URL 的有效期与无法即时撤销风险须明确，不能承诺账号切换后已签 URL 立即失效。Local v2 执行继续不支持，不跨模式 fallback；Local Asset/Storage 原语保留。

## 7. 数据流

```mermaid
flowchart LR
    S[固定 Definition v2 / Run snapshot] --> W[现有 Workflow Worker]
    W --> E[Executor: Fake / 后续 D2]
    E --> J[持久 intent 与已知结果暂存]
    J --> O[现有私有 Storage: create-only / GET verify]
    J --> T[短 PG Output Commit]
    O --> T
    T --> A[Attempt.outputs + immutable slots + receipt]
    T --> N[现有 NodeRun succeeded]
    A --> R[受权安全查询 / RunOutputManifest]
    A --> D[同 Run Data resolver]
    N --> D
    A -. C02-04 受控消费 .-> V[AssetVersion / promotion receipt]
    V -. E1 .-> X[Review / Export]
```

媒体与纯 JSON 均不依赖正式 Version 才能成为普通输出；asset-version 端口的发布依赖真实固定 Version。GD-02 是否允许这一类型化区分，是本轮需要批准的解释边界。

## 8. 验收清单

DP-01～08 沿用治理检查编号，不是正式阶段。设计审查时全部为 **Planned / Not Run**；当前版本逐项状态见 [修复验收记录](d1-fix-verification.md)，不能用旧检查点代替当前证据。不得用仅 JSON 成功抵消媒体缺口。

| 检查 | 必须覆盖及客观证据 | 范围 |
| --- | --- | --- |
| DP-01 | 多节点/多端口/multiple 输出；同一输出 ID 在 PG/Worker 重启/HTTP 回读一致；固定 revision/manifest/输入关联；历史 JSON 不回写 | Unit + Server PG/HTTP；Local unsupported 回归 |
| DP-02 | JSON Schema/深度/配额边界、PNG/JPEG 合成字节真实 PUT/GET/digest；错 MIME、截断、超限、缺失/损坏拒绝；未支持媒体能力门禁 | 实际私有存储兼容实现，不能用内存字典冒充文件存储验收 |
| DP-03 | 同槽同内容/响应丢失/并发写只返回一份；同键异内容冲突；旧 fencing 写状态/覆盖对象均拒绝；多槽原子可见 | PG 并发与对象键竞争，计数/唯一键证明 |
| DP-04 | intent→PUT→校验→PG commit→receipt 各点崩溃/断网；新 owner 仅恢复已知结果，Executor 调用计数不增加；commit 结果未知先查权威记录 | 多进程 Worker + PG/对象存储故障注入 |
| DP-05 | Owner/Editor/Admin/Viewer、撤权、停用、跨项目同名/IDOR、旧账号迟到请求、content/download 绕路及日志泄漏 | 既有权限矩阵 Local 原语/Server 隔离、G01 回归 |
| DP-06 | Fake JSON/合成媒体明确 simulation；无伪 Invocation/model/usage；完整 lineage 可信派生且不可伪造；前端只获安全 DTO | 契约/Server API；C02-04 后续版本承接另验 |
| DP-07 | 未知结果不可自动重调；取消与 publish 并发；租约切换、同 Run 并行一个已知一个未知；已提交字节丢失、删除/pin 竞态、cleanup 引用保护 | [失败矩阵](gd-02-output-commit-contract-draft.md) 每行有故障证据，历史不复活 |
| DP-08 | GD-02 获批，读口/原子 publish seam 能供 C02-04 消费；无 AssetVersion 越界创建、无未提交 Data 可见、无终态回填 | 契约测试；正式版本端到端仍由 AS-02/04/05/06 承担 |

实施后按既有总矩阵做两轮完整回归（单元、PG、C01/G01、C02-01/G02/C02-02/C02-03、R1～R4、Typecheck/Lint/Build/diff），逐项记录通过/失败/跳过/取消和环境。D1 无新增正式 UI；既有 Canvas 状态/刷新回归用 Chrome，C02-04 结果预览/资产化的 Chrome 验收留后续，不能替代。本轮未跑以上功能检查。

## 9. C02-04 进入条件

- GD-02 类型化提交顺序及与 Approved R1 的解释/差异已经产品和技术审查；必要的最小 ADR 先批准，现有 Approved 文件不直接改。
- 输出值/持久结构、schema/配额/媒体首版类型、Fake 来源、权限、清理/恢复协议获批；仅设计稿不算完成。
- D1 实施并取得 DP-01～08 所有适用项和两轮回归实际证据；不适用项经范围批准，首版 AS 所需类型不能缺失。
- 读口、引用保护和去重 handle 真实可用；没有 unresolved outcome_unknown、对象丢失或跨项目问题被误当可交付输出。
- C02-04 的首次 Version、可信 workflow source、Fake material 兼容与 promotion receipt 方案审定；E1 服务缺口仍留 E1，不以当前 Server API 已齐全为前提。

本轮只交付设计，不满足上述实施/验收门禁，C02-04 保持 Blocked。

## 10. 需要产品/技术审查的决定

| 决策标签（非阶段） | 推荐 | 未批准影响 |
| --- | --- | --- |
| OD-01 / GD-02 | 普通 JSON/媒体只需 Output Commit；显式 output.save-asset 节点在固定 Version 提交后才能 succeeded/发布 asset-version。事后另存单独 receipt，不回填原 Run | 见配套契约差异表；阻断媒体提交与 C02-04 解锁 |
| OD-02 | Attempt 仍为 inline 正文权威；operationId→batchId→outputId 关系和唯一键按第 3 节冻结；动态 manifest 一次冻结；新旧 Reader 双轨且不回填历史 | 批准后才可做追加迁移；旧 Writer 不支持新合同就明确拒绝 |
| OD-03 | 首版仅 JSON/Text/Boolean/PNG/JPEG；采用 50 MiB、16,384 边长、40 MP、256/512 MiB 解码预算、10 秒超时硬边界；项目/Run 配额未显式配置则关闭媒体 | 项目/Run 容量数值仍需产品确认；不得按“全部媒体”验收 |
| OD-04 | running→unknown 前分流；原 Attempt token + 当前 Job lease 联合校验；仅恢复 frozen manifest 与完整可重读结果；双 Worker/取消以 job+operation CAS 线性化；失败转运维阻断 | 不改 SQL019、不复活终态、不自动重调；协议批准后实施 |
| OD-05 | Simulation 沿 Output→MaterialRef.mock→AssetVersion workflow source 传递；放宽 Server false-only DTO，详细 lineage 留 receipt/ledger | 最小方案不需 ADR；若改冻结 MaterialRef/AssetVersion 必填字段则单列 ADR |
| OD-06 | 7 天仅无引用 staging/orphan；双重引用根检查；deletion_pending 与 pin/publish 串行；unknown 保护；committed output 不受 7 天清理 | 7 天及历史留存仍待产品确认，批准前不启动自动删除 |

审批本文件不代表 D1 实施通过、C02-04 Ready、真实模型调用授权或 P09-D 完成。审查后再决定是否授权代码实施。
