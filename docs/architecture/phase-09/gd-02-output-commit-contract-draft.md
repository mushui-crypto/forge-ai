# GD-02｜Output Commit 与可选 AssetVersion Commit 时序契约草案

## 2026-11-13｜D1 修复实现说明

本轮沿已批准的 recovery_blocked 映射修复原 Runtime：读取前领取 operation 恢复所有权，发布事务校验原 Attempt token + 当前 job/recovery lease。frozen 是待验证候选，不能仅凭 manifest 宣称结果完整；暂不可读、证据不一致或基础设施不可用时保留候选、阻断发布，不重新 execute、不将其直接写为终态 unknown。缺 manifest/持久 payload 的真正未知 dispatch 仍走 immutable outcome_unknown。

解码改为有界准入，正常调度在 dispatch 前等待；media staging 在完整解码前冻结身份并持久写字节。未配置并验证硬内存隔离时媒体能力禁用，不能以 RSS 采样代替 256/512 MiB 预算。当前环境资格验证 Blocked，未声称媒体验收通过。详细证据与剩余门禁见 [修复记录](d1-fix-verification.md)。本轮不改 Approved 契约，不实现 Promotion/AssetVersion。

产品已批准本稿的类型化原则：普通 JSON/媒体经 Output Commit 成功，显式 save-asset 由 C02-04 在固定 AssetVersion Commit 后成功；本轮只实施 D1。AssetPromotionService/Promotion Operation 仍属于未启动的 C02-04 设计，不将原则批准视为资产实现或验收授权。当前进度见 [D1 实施记录](d1-implementation.md)。

日期：2026-11-12。状态：**Draft / Pending Product Approval**。GD-02 是 C02-04 的技术设计门禁，不是新阶段，不因本草案交付解除阻断。配套模型、代码核对、API 与 DP 验收见 [D1 技术设计](d1-run-output-persistence-design.md)。本轮不修改 Approved 契约，不实施业务代码/SQL。

## 1. 合同依据与待批准解释

依据：[Graph R1-02](graph-contract.md)、[Execution R1-03](execution-design.md)、[ADR P09-03](adr/03-execution-state-recovery.md)、[资产集成早期设计及 R1-05 隐私合同](asset-integration.md)、[R1-04 Server API/授权](server-api-gap.md)、[ADR P09-04](adr/04-server-api-authorization.md)、[ADR P09-05](adr/05-workflow-data-privacy.md)。批准要求包括单一图/Runtime、固定输入与快照、跨 Workflow 固定 Version、无隐式端口转换、按 operation/checksum 恢复已暂存结果、未知外部结果禁止重放、终态不复活及历史引用保护。

产品已批准“D1 只负责输出持久化；C02-04 首次创建 AssetVersion”。较早的资产集成生成结果流程先保存 Material/Version，再提交 NodeRun 版本引用；该流程不能直接被理解为允许 D1 擅自建版本，也不能被理解为所有 JSON/中间媒体都必须资产化。GD-02 需要批准下述按端口/节点职责区分的提交语义；若审查认定 R1 要求所有媒体节点都先有 Version，本草案不自动生效，必须先批准最小 ADR 差异。

## 2. 推荐时序及成功判据

“Executor 返回成功”只证明获得候选结果，不能直接把 NodeRun 标为 succeeded。Runtime 先校验完整 batch，确认持久化、来源、权限、fencing 和可选版本门槛，在原子发布事务中才改 NodeRun。

| 输出/节点 | 顺序 | 何时 succeeded / Downstream Ready |
| --- | --- | --- |
| 纯 text/boolean/json | Execute → 校验 → Output Commit | 成功 Attempt.outputs 与所有必需槽、receipt、NodeRun 同 PG 事务提交。无需 Material/Version；Data 从成功 Attempt 读取 |
| 普通媒体生成/处理节点 | Execute → 稳定对象写入/完整校验 → Output Commit | metadata、引用根、输出描述、receipt、Attempt/NodeRun 原子提交。后续同 Run 的 material.* 消费者可读取；不创建 Version，不允许直接传给 asset-version 端口 |
| 显式资产保存节点 | 输入已提交 Material → 准备未发布输出 → C02-04 AssetVersion Commit → 发布 asset-version 输出/Node success | 使用已有 output.save-asset@1 概念（当前 disabled、仅 image 端口）。必须先有受控资产服务创建的固定 Version 及其幂等收据，才能发布该节点的 asset-version 输出。D1 不调用版本创建 |
| 已有 asset-version 引用输出 | 验证同项目 Asset/Version/Material 与可用性 → Output Commit | 不必新建 Version；不可只凭非空字符串成功；提交的固定 ID 不随 currentVersion 改变 |
| 运行后用户显式“另存为资产” | 已 committed 输出 → 独立 C02-04 promotion operation → Version/来源/receipt → Canvas 引用 | 单独操作结果；原 Run/Node/Attempt 已成功则不再改写 refs/outputs/snapshot，不追溯改变已调度下游 |

这里“Optional AssetVersion”是由明确的节点类型/端口职责选择，不是前端运行时随意勾选、也不是偷偷加进现有 Definition 的 promotionPolicy 字段。当前 Registry 已有显式 save-asset 节点，可复用其职责；若其他媒体/文本要资产化，需后续明确 manifest/新 Revision 与契约，不能把该 image 节点改成任意类型。Review/E1 不参与 D1 成功条件；正式导出须等 Approved Version，但不因此让所有执行都进入 awaiting_review。

对于 save-asset，推荐在**同一短 PG 事务**调用受控 tx-bound Asset Repository/Service 原语，完成 Version、Material 关联、promotion receipt 及该节点的输出发布；字节提前由 D1 验证并持有引用。逻辑顺序为“Output Prepared → Version Commit → Output Published/Node Success”，不是对外先发布一个不存在 Version 的 asset-version 输出。若现有 Asset Service 无法加入同 tx，C02-04 必须采用 durable promotion operation：先提交唯一 Version+收据，再在当前 lease 下发布同一 Version 的输出；失败窗口仅允许查收据完成本地提交，不能重复 append。前一方案优先，后一方案仍需 C02-04 详细设计审查。本轮不实现这两种资产路径。

## 3. 原子发布与读取不变量

1. NodeRun succeeded 的充分条件：固定合同下所有 required 输出验证成功，batch 一致且已持久化、权限有效、当前 lease/fencing 合法；asset-version 端口有真实同项目固定 Version；没有待处理提交错误。Executor 返回、PUT 成功、签名 URL 和 UI 显示都不等于这个条件。
2. 同一个节点多端口/multiple items 必须一次原子发布；可提前逐文件暂存，不能让下游看到半个 batch。可选端口缺失按 manifest 规则，不用 null 冒充成功。
3. 正式读口和 Data resolver 联查成功 Attempt+committed batch；预发布 journal/Material 不算输出。Dependency 仅等上游成功；Reference 不建立依赖。Data 额外验证引用/可用性，不允许未提交数据兜底。
4. 新媒体输出引用不写 NodeRun.outputRefs；该字段仍仅为 Version IDs。只有显式保存/固定 Version 输出按既有规范记录 Version refs。TaskRun artifactRefs 继续原类型，不能增造 material-as-asset。
5. 新 owner 恢复同一个已知结果，不创建新 attempt，不改原 dispatch token，不重新执行 Executor；发布是当前 job fencing 对本地提交的授权，不是将旧 Worker 权限转给新 owner。
6. 已提交输出/Version/Attempt/Run snapshot 不可修改。文件可用性另记观测；媒体丢失不能用新生成字节替换旧 SHA-256，也不能回改历史成功。跨 Workflow 共享只经固定 Version。

## 4. 状态机

下图的 Intended/Staged/Verified/Published/Retained 是**拟议 OutputOperation 恢复检查点**，不是新的 NodeRun/WorkflowExecution 枚举，不能供独立调度。Published 由 PG 提交决定，不能只写 journal 就宣布发布。

```mermaid
stateDiagram-v2
    [*] --> Intended: dispatch 事务 / operationId + 原 Attempt token
    Intended --> ManifestFrozen: 完整动态 manifest 一次冻结
    Intended --> Unknown: 已发送但无完整持久结果
    ManifestFrozen --> Staged: 全部值可持久重读
    Staged --> Verified: 全量 GET/解码/摘要/配额通过
    Staged --> RecoveryOwned: 原 lease 过期且证据完整
    Verified --> RecoveryOwned: 原 lease 过期且证据完整
    RecoveryOwned --> Verified: 新 Job lease + 原 Attempt token 联合校验
    Verified --> Published: 同 tx Output Commit / save-asset 含固定 Version
    RecoveryOwned --> RecoveryBlocked: 本地提交恢复预算耗尽
    RecoveryBlocked --> RecoveryOwned: 运维修复后重取 lease
    ManifestFrozen --> Retained: 取消或确定失败
    Staged --> Retained: 取消或确定失败
    Verified --> Retained: 取消先线性化或权限丢失
    Unknown --> Held: Attempt outcome_unknown / 禁止重放
    Retained --> CleanupEligible: 无引用且 7 天策略获批
    Published --> [*]
    Held --> [*]
    CleanupEligible --> [*]
```

| 既有领域对象 | 过程中的状态 | 终态规则 |
| --- | --- | --- |
| NodeRun | pending→running；暂存/校验/本地提交恢复期间仍 running；若外部未知沿现有阻断 | succeeded 只在发布；确定失败 failed；确认取消 cancelled。succeeded/failed/cancelled 不回 running |
| Attempt | running，绑定原始 dispatch token/inputs | 成功 outputs 非空；失败/取消 outputs 为空；outcome_unknown 禁止直接更新，遵守 migration019 |
| Execution/TaskRun/job | 由现有 state/terminalize 维护；已知本地恢复使用同 job 的受控恢复路径 | 不另造 output Run。未解决外部结果 paused/outcome_unknown；全部所选节点成功才最终 succeeded |
| OutputOperation | 记录 intent、暂存、验证、发布或保留；每步 CAS、receipt | 不驱动第二 Runtime；取消不等于外部调用停止；保留证据不是成功输出 |

### 新 owner 恢复的精确限制

Staged/Verified 证据必须包含可重新读取的完整 payload：inline 可以是受限 journal 暂存；媒体必须能从预分配私有对象 key 读到相同字节。仅有成功响应码、文件名、checksum 或 manifest 不够。PUT 前崩溃且已丢失原字节时，不能“按摘要重新生成”；若对象也不存在，保持待处理并报告产物丢失，不开放执行重放。

当前 `recoverWorkflowCheckpoint` 会把任何 running Attempt 改为不可再修改的 outcome_unknown，当前 `commit` 又要求 Attempt token 等于当前 job token。因此新增能力不能只“捕获错误后重试 commit”，必须把下列分流插在 running→outcome_unknown 之前。

#### 恢复所有权获取

1. 恢复扫描器沿用现有 Runtime 的 `recoverExpired`，以 `FOR UPDATE SKIP LOCKED` 取得过期 job 行；不创建 output worker。
2. 在同一短事务锁定对应 operation/Attempt，验证 Attempt 仍为 running、`Attempt.fencing_token = operation.originalAttemptToken`、operation 未 Published/Retained、job 的旧 lease 已过期。
3. 先判证据，再决定动作：未发送可安全 requeue；已知完整结果进入 recovery claim；已发送但不完整进入 unknown。判定不得依赖 Worker 内存。
4. 已知结果通过 CAS 取得所有权：job 保持/回到 running，写新 `lease_owner`、`lease_expires_at` 并递增 job fencing；operation 以 `WHERE recovery_owner IS NULL OR recovery_lease_expires_at<=now()` 写同一 owner、当前 job token 和 recovery epoch。CAS 失败者退出。普通 dispatcher 看到原 NodeRun/Attempt running，不得再次 execute。
5. 新 Worker 在事务外按 frozen manifest 完整 GET/解码校验，期间只续当前 job/recovery lease；不得持有 job、Execution、Material 行锁做网络 I/O。
6. 发布事务再次联合校验：原始 Attempt token 未变、当前 job lease owner/token/expiry 有效、operation recovery owner/token/epoch 有效、manifestDigest 与 bytes 一致。原 Attempt 身份不变，只允许该行 `running→succeeded|failed|cancelled`；不得把原 token 替换成新 token，也不得创建新 Attempt。

#### 已知完整、未知与恢复阻断的证据

“已知完整结果”必须具备 frozen manifest，且每个 required slot 都有可重新读取的完整值：inline 为受限 durable staging payload；媒体为稳定私有 key 上与 manifest 的 sha256/byteLength/MIME/完整解码一致的字节；可查询外部系统时，还需响应 ID 与固定 operation 的可信匹配。成功码、request ID、文件名、checksum、HEAD、部分端口或 Worker 内存都不够。

“未知结果”指已有可信发送证据，但缺完整 frozen manifest，或任一 required 结果无法持久重读且外部系统不能权威补查。它使用现有 paused/job outcome_unknown 路径，并把仍 running 的 Attempt 按现有规则转 outcome_unknown；禁止 Executor 重调。**已经持久化为 outcome_unknown 的 Attempt 不在首版自动恢复范围**，即使后来发现文件也不复活。

“恢复阻断”指结果已知完整，但 PG/对象存储/权限或校验基础设施持续无法完成本地发布。有限退避建议为 1/2/4/8/16/30 秒加抖动、主动预算 5 分钟；耗尽后 operation 记 `recovery_blocked` 原因和最后证据，job 停止 dispatch 并进入现有 outcome_unknown 运维门禁，但原 Attempt 保持 running，避免把“外部未知”与“本地提交待修”混成不可恢复终态。只有修复根因后，授权运维动作才能重新获取 recovery lease；动作仅允许 verify/commit/retain 同一结果，不允许 force success、换 payload 或 execute。若产品不批准该运行状态映射，必须先提供可表达 recovery-blocked 的最小 ADR 差异，不能退化为终态复活。

同 Run 并行节点逐 Attempt 分流：已知结果可完成或保留；任一 unknown/recovery-blocked 都禁止新下游 dispatch 并阻断 Run 聚合成功。恢复服务必须暴露只读运维信息：operationId、阶段、原始/当前 token 摘要、manifest/对象检查结果、重试次数、最后错误和允许动作；不得返回敏感 payload、签名 URL 或提供浏览器 force API。

这是一项现有 Runtime 的恢复扩展，需要审查和新测试。不能修改已应用 SQL019 或放宽终态保护来省略恢复协议。任何新的 snapshot/持久化扩展均按 ADR 的扩展批准边界办理。

## 5. 事务、文件一致性与锁

PG 与对象存储之间没有分布式原子提交，采用“先可定位暂存，后原子发布，失败可恢复”。

```mermaid
sequenceDiagram
    participant W as 现有 Worker
    participant P as PG / intent 与状态
    participant E as Executor
    participant S as 现有私有 Storage
    participant D as 同 Run 下游
    W->>P: dispatch intent / 固定 operation 与合同
    W->>E: execute 一次
    E-->>W: 候选输出
    W->>P: 保存已知响应及 stable manifest/key
    W->>S: create-only PUT 同一字节
    W->>S: 完整 GET / hash / size / type
    S-->>W: verification proof
    W->>P: BEGIN 当前 lease/权限/状态/Material 锁
    Note over W,P: 资产节点的 Version+receipt 由 C02-04 在此受控提交
    W->>P: 全 batch + refs + Attempt + NodeRun + receipt / COMMIT
    P-->>W: 已提交或由 receipt 查证
    D->>P: 只读成功 Attempt / committed batch
    D->>S: dispatch 前校验/读取固定字节
```

无媒体 JSON 路径跳过 PUT/GET。Executor 响应到 durable staging 之间仍可能崩溃，只有成功响应并不足以恢复，必须明确进入未知结果。

拟议统一锁顺序：`server_workflow_jobs` → `workflow_executions` → `task_runs` → `workflow_node_runs`/原 Attempt → OutputOperation/Batch → 按 materialId 升序的 Material metadata →（save-asset 时）Asset aggregate/Specification → AssetVersion → refs/slots → promotion/output receipts。取消、恢复、正常 publish 和 cleanup 都必须遵循该顺序；cleanup 从 Material 起锁时不得反向再锁 job/Execution，而应在锁 Material 后用只读/同序预检并在冲突时退出重试。实现前须与 appendVersion、beginDelete 和永久清理做死锁测试。同事务保持短，不在持锁时做远程 I/O；跨服务必须共享同一个 `PoolClient`/tx-bound repositories。

Output Commit 的 CAS 条件为：job 当前 owner/token/lease 有效且未被更早取消线性化；Execution/NodeRun 非终态且 NodeRun=running；Attempt=running 且原 token 匹配 operation；operation 属于同 project/execution/node/attempt、manifest frozen/verified、当前 recovery token 匹配；batch/slot digest 无冲突；所有 Material 非 deletion_pending 且引用可写。事务内先写 refs/slots/receipt，再更新 Attempt.outputs/state、NodeRun、Execution/TaskRun 和 operation Published；任一步失败整体回滚。Attempt CAS 影响行数必须为 1，receipt 唯一冲突只允许同摘要重放。

双 Worker 竞争时，job 行锁 + operation recovery CAS 只允许一个当前 token；败者不得校验后“顺手提交”。旧 Worker 即使持有完整字节，也因 job token 失效和 operation owner 不匹配而失败，且 create-only key 不能覆盖。取消与恢复共用 job 锁：取消先线性化则 recovery 不发布，Attempt 进入 cancelled/Retained；publish 先线性化则该节点保持 succeeded，随后取消只停止未开始节点，不能撤回已发布输出。

pin/cleanup 的线性化点在 Material 行锁及引用检查：新输出 pin 必须拒绝 deletion_pending；cleanup 执行前重查 workflow_output/运行固定输入/版本/导出/tombstone/待恢复根，有任一根就停止删除。PUT 前 orphan/intent 记录必须先独立持久化，PG 发布失败仍能找到对象；PG 成功但清 orphan marker 失败不能误删已引用对象，cleanup 必须重新查询 refs，而不是仅看 marker。

公开成功提交前全量 GET 只证明检查时的内容，不能消除之后管理员/存储故障删除的风险。首版下游实际执行前重新 GET 校验，读取完整 bytes 或持有不可变版本句柄后才产生新副作用；缺失/损坏返回 OUTPUT_UNAVAILABLE 并阻断。若已发布后丢失，记录独立健康异常，禁止改变历史内容；仅有可验证同 digest 副本时恢复相同字节，不允许重新生成冒充修复。

## 6. 失败场景与恢复矩阵

每行均为**待实施验证**，不是已通过报告。恢复只重放可证明安全的存储/数据库提交；本地 operation key 不能保证外部供应商 exactly-once。

| 场景/注入点 | 权威判定/可见性 | 恢复动作与禁止事项 | 验收证据 |
| --- | --- | --- | --- |
| dispatch intent 前失败 | 无已发送证据，未公开输出 | 依既有门禁重新处理未发送操作；不先写假 Attempt 成功 | 调用计数为 0，无悬空 output |
| intent 后已发送、响应未持久化 | 未知，不能推断失败或成功 | paused/outcome_unknown；供应商无查询则保持阻断；不再次调用 | 调用计数不增，无 Data dispatch |
| Executor 成功但 schema/类型/配额无效 | 未提交输出；确定校验失败 | 记录安全错误，Node failed；保留副作用证据，不自动重跑 | 无任意截断/假成功/敏感日志 |
| manifest intent 成功、PUT 失败/超时 | 同 key 对象可能存在，尚不可见 | HEAD 不作完整证明；GET 比对，存在相同内容继续；确知缺失且原字节可恢复才重 PUT；仅剩摘要而字节丢失则待处理，不重生成 | 同一 key/Material，输出未提前暴露 |
| 文件成功、metadata/PG 发布失败 | 对象已知但未 committed | 按 intent/key/hash 恢复原提交；无引用/无恢复后才允许清理；不重新生成 | 重启后同 identity，零新增 Executor 调用 |
| GET 校验超时/字节损坏 | 未验证 batch，不可见 | 保留暂存，重新校验同一对象；坏内容不能覆盖同 key；确定错误安全失败/隔离 | 校验失败无 Node success |
| 多端口第二个文件失败 | 整个 batch 未公开 | 恢复原 batch；不能读取先完成端口；不以可选端口规则绕过 required | 并发读取看不到部分 batch |
| PG COMMIT 响应丢失 | 可能已成功 | 先查同 operation receipt + Attempt + slots；已提交返原结果，未提交才按原 hash 恢复 | 单一批次/节点成功事件，无双写 |
| 旧 Worker 在换主后返回 | token 失效，不能发布 | 旧 owner 不能更新状态/receipt；create-only key 无法覆盖；新 owner 校验已有证据 | 双 Worker 强制竞争、旧 token 拒绝 |
| Worker 在验证后/提交前崩溃 | 有 durable 已知结果，Attempt 仍 running | 在未知终结前受控恢复；原 token 保持、新 lease 授权恢复；不重调 Executor | 重启完成相同 output，完整恢复事件 |
| 两个新 Worker 同时恢复 | job/operation CAS 只能有一个 recovery owner/token | 单赢家续租、校验和提交；败者退出且不得改 Attempt/receipt | 两进程 barrier 竞争，单一 Published/事件 |
| 已经 outcome_unknown 又找到文件 | 文件存在不证明所有副作用/结果 | 首版不将未知 Attempt 改成功；保留人工审查证据，不删记录或强推状态 | SQL019 保护仍有效，恢复 API 不提供 force |
| 取消与发布同时发生 | 当前 job 锁决定线性化先后 | 取消先获锁则不发布，保留 staging；发布先完成则已成功节点不回滚，后续取消停止新 dispatch | 两种顺序均无假撤回/新副作用 |
| 撤权/账号停用/跨项目恢复 | 当前授权失败 | 停止发布和新 dispatch，隔离保留已得数据；不让另一个 actor 继承完整 payload 权限 | 四角色/撤权/IDOR/迟到响应拒绝 |
| PG 成功、对象事后丢失/损坏 | 历史 committed 不改；availability 异常 | 阻断新消费者/下载；只恢复同 digest 可信副本，不改 Version 或重新调用模型 | 外部删除后读/dispatch 失败，历史 checksum 不变 |
| PG 成功、孤儿标记清除失败 | refs/receipt 证明已提交 | 重试清 marker；cleanup 重查引用后不得删除 | cleanup 与发布并发，已引用字节存活 |
| cleanup 已排队时新增 pin | 存储可能 deletion_pending | 同 Material 锁串行；deletion_pending 拒绝 pin，不能把待删除对象发布 | 双事务 pin/delete 竞争，无悬空引用 |
| save-asset Version commit 失败 | 该资产节点输出未发布 | C02-04 按 promotion key/CAS 恢复；不重复 append、不将普通媒体改成 Version 字符串 | 同一 semantic slot 至多一 Version（后续 AS 验收） |
| Version 成功、节点输出发布失败 | 固定 Version+receipt 可查，节点仍未成功 | 查询原收据再发布同 ID；取消则保留 Version/映射，不改历史或再建一个 | 分事务备选的 crash 注入（C02-04） |
| 事后另存响应丢失/Canvas 写入失败 | 原 Run/Output 不变；Version 以 receipt 为准 | 同 promotion key 恢复原 Version，再以 Canvas CAS/operation 恢复引用；不回填原 Run | 重复请求单一 Version/Canvas 对象（C02-04） |
| 上游失败/同 Run 一支未知 | 普通下游尚不可 Ready | 依既有 failure/unknown 收束停止新 dispatch；已完成输出保留，未知支不自动重跑 | 多分支 DAG，Reference 不阻塞、Data 不越门禁 |
| 已知完整结果持续无法本地提交 | operation=recovery_blocked；Attempt 保持 running；job 运维门禁 | 停止 dispatch，保留 manifest/对象/原 token；修复后仅重取 recovery lease 完成同一提交或 retain，不重调/换结果 | 超过恢复预算、运维查询、修复后同 identity 提交 |

Output Commit 的暂时失败不能直接转换成“可安全重试的执行失败”。确定不可恢复的格式/字节错误可以按 existing definitive error 结束；结果未知则保持阻断。重试按钮不因 D1 开发解禁，Run Retry/Node Retry 仍需现有 Runtime 的安全 lineage 能力证明。

## 7. AssetVersion 幂等与来源交接（C02-04 设计边界）

D1 提供不可变 output handle，不接受浏览器构造 Material/checksum/Revision。当 C02-04 执行 promotion，推荐 semantic identity 包含 project、outputId/slot、目标 Asset（或创建意图 ID）、固定 spec/input digest、操作用途；同一次用户操作的重复请求共享 key，同键异参冲突。不要简单把 HTTP key 当跨重启唯一 Version 约束；promotion receipt/唯一索引要证明同 semantic operation 单赢家。

首次 create/append 使用现有 Asset Service 和 expectedRevision，Version、source、Material association 和 promotion receipt 同 PG 事务；已有 receipt 返回原版本，不能在 CAS 冲突后换 key 偷偷 append。独立显式“再保存为另一个资产”是否允许属于产品选择，应产生新的用户意图而不是幂等失败重试。Version 来源复用 ArtifactSource.workflowExecutionId，output ledger 解析到 NodeRun/Attempt/port 与固定 Revision；不擅自增加冻结 AssetVersion 必填字段，不编造 ModelInvocation。

Fake JSON 只是模拟输出；若 C02-04 验收 Fake 媒体版本，必须沿 `OutputSlot.simulation=true → MaterialRef.mock=true → AssetVersion.source.kind=workflow` 传递。当前 Server Material DTO `mock:false` 与此不兼容；最小方案复用冻结 MaterialRef 的 boolean 和 ArtifactSource 的 workflowExecutionId，详细 Attempt/port lineage 留 promotion receipt/output ledger，不把合成字节转成所谓真实 AI 资产。审核/Approved 正式导出由 E1 承接，D1 不伪造可交付资产。

### 现有 tx-bound Asset 能力核对

| 所需动作 | 现有证据 | 判定 |
| --- | --- | --- |
| 同一 PG 事务入口 | [business-router.ts](../../../server/src/api/business-router.ts) 95–103 行的 `write()` 用 `withTransaction`，并把同一 `PoolClient` 传给 repositories/service/storage/audit | 支持现有 Server API 组合事务 |
| Asset/Specification/首个 Version | [server-mode/service.ts](../../../server/src/modules/server-mode/service.ts) 153–164 行经 tx-bound repos 连续保存 | 支持，但输入强制 `mock:false`，来源由路由限制 |
| append Version 与 Asset CAS | 同文件 167–178 行先写 Version、再按 expectedRevision 更新 Asset；外层事务回滚可消除中间写 | 支持现有 append；版本号由列表长度计算，仍需并发/唯一约束审查 |
| Material 关联/引用 | [storage/service.ts](../../../server/src/modules/storage/service.ts) 162–171 行用同一 client 锁 Material，写 `asset_version_materials`、`material_references` 并标 referenced | 支持现有关联；`deletion_pending` 被拒绝 |
| Provenance | [domain.ts](../../../src/infrastructure/repository/domain.ts) 4、12 行已有 workflow source；`asset_versions.source_snapshot` 随 Version 保存 | 领域形状支持；Server 路由当前只允许 manual/task，未验证 output handle |
| Promotion Receipt | [business-router.ts](../../../server/src/api/business-router.ts) 168–188、197–210 行只写 `ServerModeApi asset.create/append-version` HTTP 幂等收据 | 不支持 semantic output promotion receipt |
| 固定 Version 输出 + NodeRun Success | Workflow Runtime [state.ts](../../../server/src/modules/workflow-runtime/state.ts) 89–101 行独立提交 Attempt/Node/Run，未调用 Asset tx 原语 | 不支持同事务组合 |

结论：现有代码能在一个 tx-bound PG 事务内完成“Version + Material 关联 + source snapshot + HTTP receipt”，但**不能**在该事务内完成受信 Workflow provenance、Promotion Receipt、固定 Version 输出发布和 NodeRun Success 的完整清单，因此 GD-02 当前为“不支持，存在可复用事务基础”，不能标为已满足。

最小改造方案是在 C02-04 提取不拥有事务的 `AssetPromotionService.commit(tx, trustedOutputHandle, semanticKey, target, expectedRevision)`：只接受服务端解析的 committed output；复用 `ServerModeService` 的 tx-bound repositories 与 `StorageService.linkVersion(client,...)`；放宽 Server Material 的 false-only DTO但强制 mock 逐跳相等；验证 workflow source；写带 UNIQUE semantic key/payload digest 的 promotion receipt；返回固定 Version ID。Workflow Output publisher 在同一 `withTransaction`、同一 PoolClient 和统一锁序内调用该原语，然后发布 asset-version slot、Attempt/NodeRun/Execution/TaskRun。HTTP create/append 路由可继续使用原入口，不要求框架迁移。

若组织边界使同事务不可行，备选为持久化 Promotion Operation：`prepared → version_committed → output_published`，semantic key 对 `(projectId,outputId,targetIntentId,purpose)` 唯一，payload digest 不同即冲突。第一事务创建/关联 Version、provenance 和 promotion receipt；第二事务在当前恢复 lease 下查询该收据并发布同一 Version ID/Node success。崩溃、取消或响应丢失均只能查收据继续或 retain；不得重复 append、删除已提交 Version 或让原 Attempt 终态复活。该备选需单独故障注入和运维查询，优先级低于同事务方案，本轮不实施。

## 8. 契约冲突与备选方案

| 检查 | 判定 | 推荐 / 备选与审批门槛 |
| --- | --- | --- |
| 所有媒体必须先 Version vs D1 不建版本 | Approved 资产流程存在此解读风险，不能直接宣布已消除 | 推荐按 ordinary material 与 save-asset/asset-version 区分；需 GD-02 审定。若审查要求所有媒体先 Version，则方案 A：正式批准最小 ADR 明确中间媒体输出；方案 B：保持旧要求，媒体成功必须等 C02-04 版本适配器，D1 只能先交付持久化原语，C02-04 仍 Blocked |
| material→asset-version 隐式转换 | 与 Graph R1-02 冲突 | 拒绝；使用显式 save-asset 和固定 Revision，不改旧端口类型 |
| Run 成功后补 refs/输出/快照 | 与终态/快照不可变约束冲突 | 拒绝；独立 promotion operation/Canvas 引用，不改历史成功 |
| unknown Attempt 自动改成功/重调 | 与 SQL019 当前不可变规则及未知重放门禁冲突 | 首版拒绝；仅在 running→unknown 前识别已知暂存；历史 unknown 处理另提协议 |
| 新 media value / schema policy / snapshot 扩展 | 尚未批准的实现结构，不是现有能力 | 先审输出版本合同与 ADR 扩展边界；追加迁移只在后续授权实施，旧 SQL/快照不改 |
| 全部输出自动成资产/借 Review 阻塞执行 | 与产品 D1/C02-04 分工及事后审核方向不符 | 拒绝；只 asset-version 节点要求版本，其他输出可不资产化 |
| Fake media 被写 mock:false | 当前 Server DTO 无法诚实承接 Fake Version | 先批准兼容路径；不得以 DTO 限制为理由清洗来源；真实模型仍 D2 |
| 事后审核可直接复用当前 Review.open | Shared open 状态门禁与 succeeded Run 不匹配，Server 写接口不可用 | E1 必须单独设计事后审核/正式导出，不假称现有流程已可端到端 |

ADR 差异清单如下，均只登记、不修改 Approved 文件：

1. **需产品/架构裁决：** 较早“媒体先 Version”文字若被解释为所有媒体成功前必须建 Version，则与 OD-01 的普通 material Output Commit 有语义差异；批准类型化解释即可不改 ADR，否则需最小 ADR 明确中间媒体。
2. **可能需要 ADR 扩展批准：** 若 `outputContractVersion`、quota policy 或 frozen manifest 必须进入 execution snapshot，按 ADR P09-03 的 snapshot 扩展规则另提 additive schema；不得给旧 snapshot 补默认值。
3. **可能需要 ADR 状态表达批准：** 本稿用 operation `recovery_blocked` + 现有 job 运维门禁、Attempt 仍 running 表达“已知结果但本地提交受阻”。若现有 ADR 不允许该映射，需最小状态差异；不得用 outcome_unknown Attempt 后复活替代。
4. **无需 ADR 的推荐兼容：** Server DTO 将 `mock:false` 放宽为 boolean、路由增加受信 workflow source、增加 promotion receipt/output ledger，均不改变冻结 MaterialRef/AssetVersion 形状。若要求新增其必填字段，才另提 ADR/Graph 差异。
5. **明确无差异：** 单一 Runtime/固定图、Attempt 终态不可变、未知外部结果不自动重放、D1 不建 AssetVersion、多端口原子发布和跨 Workflow 固定 Version 全部保留。

本轮没有权限自行裁决需要批准的语义风险。不得以草案“无冲突”结论替代 GD-02 审批。

## 9. 审查出口

建议一并审定 OD-01～06：类型化提交时序；持久模型/快照扩展；首版媒体/容量；新 owner 的已知提交恢复；Fake 来源兼容；清理保留规则。GD-02 获批后还需 D1 实施及 DP-01～08 证据，才能申请 C02-04 从 Blocked 转 Ready。完整门禁见 [D1 进入条件](d1-run-output-persistence-design.md)。

本轮输出只申请技术契约审查；不申请 D1 验收或 C02-04 开发批准，不将任何草案标 Approved，不启动后续功能。
