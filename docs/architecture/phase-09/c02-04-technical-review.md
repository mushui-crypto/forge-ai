# C02-04 接口与事务技术评审

## 2026-11-13｜TR 最终待确认摘要与必要补证（最新）

产品已原则批准叙事 Text 首版与 A/B 方向；具体接口、事务/幂等/来源合同及门禁尚待正式确认。沿用本文既有技术边界，不新建方案。完整 TR-01～05 的最终候选、接口/差异及逐项门禁见 [最终报告](c02-04a-development-gate-final-report.md)。本轮测试发现 D1 固定资产 mock 输入未继承 Simulation，当前 **Blocked**，不是 Ready。A 的 Version/Material/receipt 写入尚未实施，不能把已有 tx-bound Service 或新通用引用夹具称为资产化证明。本文下方“待批范围”保留为历史；原则认可不等于接口或开发批准。

## 2026-11-13｜分范围与统一决策补充（待批准）

产品失败原则已确认，技术/门禁未批。本轮仅更新非冻结技术建议：推荐有条件拆分事后 Text 文件资产 A 与媒体 B；推荐允许 failed/cancelled Run 的独立已提交成功节点被用户主动另存。完整七项可拆分性、Text Material 准备、开发/验收门禁、冻结契约差异及 TR-01～05 见 [统一分范围评审](c02-04-scope-gate-review.md)；DP 状态见 [待审矩阵](acceptance-matrix.md)。A/B 不是新正式阶段，D1 Acceptance Blocked、C02-04 Blocked 和媒体 fail-closed 均保持。

本稿下方媒体事务方案继续适用于 B；A 只做事后另存，不提前改 Runtime 或扩 image/save-asset 节点。现有 AssetVersion.material 必填，Text 需真实文件 Material，不能由 inline 读取直接宣称资产化。原 saveGenerated 的随机 key/agent_run/mock:false 路径不能直接复用；采用既有 journal/orphan/receipt 持久准备 + 单 client 领域提交的最小候选，无新迁移/实现。

日期：2026-11-13（Asia/Shanghai）。状态：**Draft / Pending Review；C02-04 Blocked**。

D1 保持 **Implementation Complete / Acceptance Blocked**，媒体保持 fail-closed。本文是可审批方案，不是业务实现或进入授权；不启动 E1/D2，不修改 Approved ADR、冻结领域契约或 SQL，不新增路由、资产写入、Executor 或 Canvas 集成。

## 1. 依据及推荐结论

- [D1 当前修复与 DP-01～08](d1-fix-verification.md)、[非媒体证据](d1-nonmedia-convergence.md)。非媒体专项只补自己的覆盖范围，不替代媒体与完整回归。
- [GD-02](gd-02-output-commit-contract-draft.md)：类型化成功原则已批准；promotion 的具体接口/事务方案仍待审。普通输出 Output Commit；显式 save-asset 先固定 Version，再发布该节点成功；事后另存不回写历史 Run。
- Approved [ADR P09-03](adr/03-execution-state-recovery.md)、[ADR P09-04](adr/04-server-api-authorization.md)、[ADR P09-05](adr/05-workflow-data-privacy.md)，及其引用的 [R1-03](execution-design.md)、[R1-04](server-api-gap.md)、[R1-05](asset-integration.md)。
- [C02-04 范围及 AS-01～09](c02-04-workflow-results-asset-integration-plan.md)。

推荐复用 ServerModeService + tx-bound PG Repository + StorageService + 既有 journal/receipt。现有事务装配足够支撑最小改造，**不选择第二套事务、恢复 Runtime 或新 Provenance 数据库**。Local AssetService 保持原有 IDB/Material/journal 路径，不移入服务端事务，也不替代 Server 验收。

## 2. 现有实现审查

| 现有实现 | 能力与真实限制 | 后续最小改造建议，均未实施 |
| --- | --- | --- |
| `createPostgresRepositories(pool,{client})`，`postgres.ts` | 所有 executor/atomic 使用传入 client；绑定后禁止 nested transaction | 继续由最外层 `withTransaction` 唯一拥有 BEGIN/COMMIT，不再调用 repos.transaction |
| `business-router.ts` 的 write 包装 | 已在同一事务完成身份/授权、service、Storage link、receipt、审计 | 新业务命令未来复用该边界；不能调用旧 HTTP API 后再补 lineage |
| `ServerModeService.createAsset/appendAssetVersion` | 可绑定事务；固化 spec/source/parent/version，append 用 revision CAS；自身不负责事务/幂等 | 提取/复用现有构建与校验原语；仅可信 Workflow 调用路径接受服务端派生的 mock boolean/source，普通 manual/task 入口保持原门禁 |
| 当前 append 与 DTO | material 类型限定 mock:false；append 运行时也拒绝 mock:true | 不能直接透传 Simulation；需内部受信参数边界，拒绝浏览器任意设置来源或 mock |
| `StorageService.linkVersion(client,...)` | 同 client 校验 Version、锁 Material、检查可用性、写 association/引用根；当前拒绝 Simulation Material | 抽取共用 pin 校验/写入原语；受信 promotion 证明 slot/batch/Material 来源一致后允许保留 mock:true。禁止公开 allowSimulation 开关 |
| `WorkflowStateRepository.commit` | 自己启动事务，Job/Execution/授权/Attempt/fencing/发布/状态共事务，提交异常后查账 | 若实现 save-asset，最小提取事务内提交原语，外层保留既有提交/查账包装；不能在当前 commit 外先独立创建 Version |
| `publishInlineOutputs` | 当前 allowlist 不含 asset-version；现有校验器的非空字符串规则不足以证明真实版本 | 未来只为明确 save-asset/固定 Version 路径增加受控验证与发布分支，不把普通媒体描述转换为版本字符串 |
| 既有 operation_journal / command_receipts | project/service/operation/key 唯一、payload hash 冲突检查、可存结果快照 | 使用现有记录表达 promotion；唯一键须来自语义身份，不能只换 HTTP key 绕过去重 |
| `src/services/asset/asset-service.ts` | Local 已有 pin、aggregate commit、journal 恢复；不是可直接共享 PG client 的 Server API | 保持模式边界；不移植成第二套 Server journal，不以 Local 成功宣称 Server 原子性 |

结论是源码层面可行性审查，**未执行任何新增资产写入或原子性实验**。同 client 端到端证明属于未来 AS-02/05/06，不能由已有通用资产 API 测试代替。

## 3. 可信输出定位与固定引用

浏览器仅提交定位/用户意图。建议事后另存命令的草案输入：

```ts
type PromotionRequestDraft = {
  executionId: string
  outputId: string
  intentId: string // 同一次显式用户操作跨刷新/重试保留；不是权限凭证
  target:
    | { kind: 'create'; name: string; assetType: string; specification: SpecInput }
    | { kind: 'append'; assetId: string; expectedRevision: number }
  changeNote: string
}
```

project/actor 来自会话及项目路径，Idempotency-Key 来自现有写协议。客户端不得指定可信 Material、storage key、checksum、版本 ID、source、simulation、Invocation、Attempt token 或恢复 lease。未知字段拒绝。SpecInput 复用现有规格输入，不新增冻结必填字段。

服务端 resolver 必须在同项目联查 output slot → batch → succeeded Attempt → NodeRun/Execution → 固定 Snapshot，并核对 operation、attempt、port/item、manifest/schema/value digest。源 NodeRun 必须成功；TR-05 新推荐允许终态 succeeded/failed/cancelled Run 中该有效结果被用户主动另存，原状态/快照不回写，其他 unknown 分支不调度；该范围尚未批准。拒绝 staging/frozen/unknown 源/失败 Attempt、随机 ID、跨项目、Legacy 无正式 outputId、任意 URL/JSON 假素材。

返回的内部可信 handle 至少携带项目、execution/node/attempt、operation/batch/outputId、port/item、dataType、固定 definition revision/snapshot digest、值/素材摘要及 simulation；它仅在服务端由事实构造，不能接收浏览器同形对象。事务内重读关键字段，不因事务外预检而免检。

当前已批准范围仍限原 image/save-asset；TR-04 新候选仅为事后另存增加叙事 Text→UTF-8 txt Material 的 A 首版，JSON/Boolean 可读但不独立资产化。此扩展及分范围门禁未批，不新增文本保存节点或修改 manifest。已有固定 asset-version 仅在校验同项目 Asset/Version/Material、可用性及来源后直接关联，不为同一引用再创建 Version；这条输出发布能力当前尚未实施。

成功响应草案仅含 `promotionId/outputId/assetId/versionId/assetRevision/replayed` 及安全来源摘要。后续读取保存的固定 versionId，绝不以 currentVersionId 重新解析历史。Canvas 关联独立提交且固定版本；改变版本须明确命令，不自动切换其他画布或定义 revision。

建议以下接口作为本次审批的具体候选，批准后才冻结并实施，本轮无新路由：

| 接口草案 | 请求/结果 | 权限与错误 |
| --- | --- | --- |
| `POST /api/v1/projects/:projectId/workflows/executions/:executionId/outputs/:outputId/promotions` | 上述 DTO 的 executionId/outputId 取自路径，正文仅 intentId/target/changeNote；Session、CSRF、Idempotency-Key 必需；新提交及同意图重放均返回存档的 201/固定 Version，replayed 可为传输状态字段 | workflow.read + asset.write；未满足门禁 503 CAPABILITY_UNAVAILABLE；源内容不可验证 409 OUTPUT_UNAVAILABLE；revision/idempotency 冲突 409；非法输入/类型 422；会话 401；归属/权限 404 |
| `GET .../outputs/:outputId/promotions/:intentId` | 查询该源/意图对应的安全收据摘要；200 或 404；无正文、Prompt、storage key/token | 当前 Owner/Editor 经 workflow.read、asset.read 及项目/源/目标归属检查；撤权立即拒绝。GET 无写副作用 |

错误复用现有统一 envelope/requestId，409 后不自动更换意图。节点 save-asset 只调用同一服务端协调原语，不通过 HTTP 自调用。现有 Output GET/summary/content 不变，summary 的 outputId 不构成保存权限。

## 4. Promotion 幂等、目标冲突及收据

推荐使用现有 journal/receipt 的唯一键承载规范化语义身份：

- 事后另存：新候选 `semanticKey = digest(projectId, actorId, 'post-run', intentId)` 固定用户意图；outputId、targetKind/targetAssetId、expectedRevision、spec/changeNote/编码版本纳入不可变请求 hash 和准备快照。同意图换源/目标返回 409，不能因目标进 key 而悄悄变为新写。intentId 在发送前持久保存；不随重试、刷新、HTTP key 更换而重建。明确“再另存一次”才产生新意图。跨 actor 不共享其私有收据；每个用户的新明确操作是独立意图，内部节点身份仍由原 operation 派生。
- 节点保存：由固定 save-asset 的原 operationId + 端口/item + 用途派生。不能加入随换主变化的 fencing token，也不能在重试时生成新 key。
- `payloadHash` 固化 source batch/value/schema digest、spec digest 或目标既有 spec revision、目标 expectedRevision、changeNote、固定上下文和最初 actor。变化的内容放进 hash，不能通过把它放进新 key 静默变成另一笔重试。
- HTTP key 绑定同一个语义意图；恢复/查账始终使用规范 key。新 Owner 修复节点本地提交仍使用原意图/actor 与当前授权，不把未知旧结果转给另一用户执行。

在同一个现有 PG 事务内先 `journal.prepare`，利用唯一键约束同意图，再显式锁定该 journal 行并检查 payloadHash、查询 receipt。当前 prepare 的既有行分支没有 FOR UPDATE；后续须窄增事务内行锁，不能声称现在就已对既存 prepared 行串行化。已完成同 hash 返回原 versionId，异 hash 冲突；prepare/receipt 与领域写入同事务，不能在 receipt 冲突后忽略返回值并提交第二个 Version。并发败者须回读赢家结果。

请求摘要和服务端首次解析的 spec/input 快照分别记录于现有 journal payload；重放比较原规范请求摘要和不可变源身份，沿用首次固化的目标 spec，不从已变化的 current spec 重算原操作 hash。receipt 查账在重新执行目标 revision CAS 之前完成，但当前身份/归属权限仍必须先检查。

append 锁定目标 Asset 并重新校验 revision、deletedAt、spec；Version 的 parent 固定为该时刻 currentVersionId。CAS 或 version_number 唯一冲突整体回滚，不覆盖、不自动换 key/expectedRevision。UI 重新展示目标变化，由用户作新的明确选择/意图；原成功 receipt 的重放优先于“当前 revision 已前进”的新写校验，但仍先检查当前身份和读取权限。

new Asset 在事务中分配 Asset/Spec/Version ID，全部回滚则无正式结果；成功后 receipt 固定其 ID。对节点的已冻结 manifest，后续只能提交同一 Version ID；无法证明时保持恢复阻断，不能换 ID/结果。

## 5. 单事务方案与锁顺序

**B 事后媒体另存推荐顺序：** A 的 Text Material 需先按 [统一方案](c02-04-scope-gate-review.md) 用现有 journal/orphan 记录固定身份、事务外 PUT/完整 GET，然后在一个领域事务内创建 metadata/Version/引用/receipt。两者复用提交核心，不复制事务系统。

1. 事务外解析可信已提交媒体，受门禁完成稳定对象 GET/hash/完整解码，持有已有 workflow_output 引用保护；该操作不调用模型、不重新上传成功输出。
2. 唯一外层 `withTransaction(pool)`；锁 active membership/user 并校验 workflow.read + asset.write 与父子归属。权限不从旧收据继承。
3. `journal.prepare` 串行化意图，重放 receipt；重读 immutable output/源成功状态/摘要；锁目标 Asset（新建则无旧行）。
4. 服务绑定 `createPostgresRepositories(pool,{client})`，执行现有 create/append 原语；Storage 共用 pin 原语保持 Version→Material 锁顺序，核对可信 handle、metadata/hash/mock、storageState，拒绝 pending/deleted。
5. 同 client 写 Asset/Spec/Version、Material association/引用根、Workflow source、promotion receipt、journal 完成及安全审计。任一步失败全部回滚。
6. COMMIT 确认后才返回固定 Version；PG 与对象存储并非同一事务。后续对象丢失另报 availability 异常，不改历史 hash/成功事实。

事后另存不锁回终态 Job，也不更新已完成 Attempt/NodeRun/outputRefs/快照。Canvas 失败仅恢复固定版本关联，不能回滚/重复创建版本。

**显式 save-asset 节点推荐顺序：** 在同一 Runtime 内消费可信已提交源输出，先完成媒体校验；本地提交由现有 Job→Execution→授权/Attempt/operation 顺序获取锁，随后 promotion journal→目标 Asset→Version→Material。同一个 client 写版本及引用/来源/收据、冻结并发布固定 asset-version slot、更新 Attempt/NodeRun 与既有 Execution/TaskRun 投影。当前 state.commit 需要窄提取事务内原语及受控资产分支；外层仍是既有 withTransaction，不嵌套 BEGIN，不给 UI 回调注入事务。

下游只能在 Version 和 slot/Node Success 全部提交后 Ready。NodeRun.outputRefs 仍是 Version ID 字符串，TaskRun.artifactRefs 保持既有结构；不把 Material ID 写作版本，不添加冻结字段。整体 Run/TaskRun 仍按既有调度收束，不要求每个节点事务把整体提前标成功。

清理沿现有 Material 行锁/引用根检查；promotion 不反向更新源 output operation，避免与 retained cleanup 的 operation→Material 锁形成环。其他版本删除/永久删除路径仍须在 AS-05/06 用并发实验核对实际锁序；若发现反向获取锁，先提交最小调整方案，不靠无限重试掩盖。

首选方案可行，因此本轮**不建议选择分事务 Promotion Operation 备选**。若未来证明无法同事务接入，须另提具体原因、现有 journal 承载的恢复检查点及逐窗口失败矩阵并重新审批，不提前建第二套恢复服务。

## 6. 失败恢复与安全边界

| 故障/竞争 | 必须行为与未来验证 |
| --- | --- |
| 媒体门禁未通过、源未 committed、对象缺失/hash 不符 | 无 Version 写入，无成功 slot；返回能力/可用性阻断，不伪造素材 |
| 事务中任一步失败 | Version/指针/association/source/receipt/节点发布整体回滚；已提交源输出保留 |
| COMMIT 回执丢失 | 先按规范意图和 hash 查既有 receipt 与固定 Version/slot；同结果返回；不可盲目 append |
| 两个 HTTP key/两个 Worker 对同意图并发 | prepare 唯一键与 Job fencing 单赢家；同一 receipt/Version，不产生多份 Canvas 引用 |
| 目标 Asset revision 冲突 | 409，保留用户已有版本与修改；不自动覆盖/追最新版本 |
| 取消先于节点提交 | 现有 Job 锁决定取消，无新 Version/成功发布；普通源输出仍保留 |
| 节点提交先于取消 | Version 与节点成功保留，取消只阻止后续 dispatch；不撤回历史成果 |
| 换主、迟到 payload | 原 Attempt token + 当前 Job/recovery lease；已知结果只本地恢复，不再 execute |
| outcome_unknown 或缺持久证据 | 保持原未知门禁，不重放、不复活终态、不靠找到文件推断成功 |
| 撤权/停用/跨项目、收据重放 | 每次当前授权；事务锁线性化；不得返回敏感收据或新写 |
| cleanup/pin 或资产删除竞争 | 同一 Material/Asset 锁与当前状态核对；无悬空引用，无误删仍有根字节 |
| 版本成功后 Canvas 失败/响应丢失 | 以 promotion receipt 查固定版本，复用既有 Canvas CAS/幂等操作只补关联；不重调模型/重建 Version |
| 后续媒体损坏 | 历史版本/摘要不变，阻断下载/新消费者；仅恢复同 digest 的可信副本 |

不声称外部 exactly-once；Retry 按现有 Runtime 能力继续禁用。已知恢复使用现有 operation/receipt，不能新增 NodeRun 终态。媒体资格和故障链未验收前，上表媒体相关断言均待执行。

## 7. Simulation、来源与隐私

可信来源仅从固定 Registry capability、实际 data edge 的已提交 batch、固定资产输入事实派生。未来 promotion 核对 slot/batch/operation 一致性，并保持 `simulation=true → Material.mock=true → Version.material.mock=true`；`Version.source={kind:'workflow',workflowExecutionId,...受信Task关联}`。simulation 与 metadata 不一致时拒绝，不自动洗为 false。

详细 output/NodeRun/Attempt/port、snapshot/参数 digest 存现有 promotion journal/receipt 与 output ledger；不新增冻结 Version.source 字段，不复制 Prompt/config/存储 key 到 Canvas 或公共摘要。Fake 不创建伪 Invocation、模型版本或 usage。Simulation 即使字节真实持久化也仍是测试来源；生产 Fake 开放与否不是本方案批准内容。Text 原正文仅 Owner/Editor 可读，主动另存后按 asset.read 可见范围共享所选文本，须明确告知并确认；不得默认扩大原输出/Prompt 访问角色，该内容边界纳入 TR-03 审批和 AS-07。

Owner/Editor 可经当前 workflow.read/asset.write 使用命令；Admin/Viewer 只有允许的摘要/资产读取。资产内容按 asset.read/storage policy，原输出敏感正文仍按 D1 Owner/Editor 分级，不能用 promotion 查询绕过。Spec/名称/changeNote 同样校验与裁剪；错误日志只含安全码/requestId。固定输入来源完整矩阵仍是未完成门禁。

## 8. AS-01～09 计划验收条件

以下全部是 C02-04 **Planned / Not Run**，不使用本轮非媒体测试冒充通过。

| ID | 必须新增/复用的证明 | 本轮边界 |
| --- | --- | --- |
| AS-01 成功输出筛选 | A/B 共用：成功源 Node/Attempt + committed slot；failed/cancelled Run 的有效输出可显式选择，unknown 旁支不执行；拒绝 unknown 源/staging/错误端口/Legacy/跨项目/任意 URL；A 拒绝 JSON/Boolean/空白 Text 的保存 | Planned / Not Run；仅设计 resolver，D1 typed inline 专项不代替资产筛选 |
| AS-02 新建/追加/已有固定版本 | A/B 共用：Server 同 client 新建/追加，parent/current/spec 正确，旧 Version hash 不变；A 新 Text 文件 Material，B 已有图片 Material；固定 Version 直接关联如纳入 B 则单验；Local 原服务独立夹具 | 不进行新增资产写入；A 不新增 Runtime asset-version 输出 |
| AS-03 字节持久化 | A：真实 txt 私有 PUT/完整 GET、编码与 value/file 双摘要、稳定准备身份；B：媒体资格通过后私有存储/IDB 回读 hash/media/size，刷新恢复；两者缺失/损坏均拒绝 | A 无资产化证据；B 等待 D1 媒体资格；blob/内存不计 |
| AS-04 Provenance | A/B 共用固定 revision/snapshot/output/Node/Attempt/Task 来源；A 新文件与 B 原 Material 的 Simulation 均原样继承；真实存在才关联 Invocation，摘要不泄密 | 资产输入来源矩阵仍待补，尚无 Version 继承证据 |
| AS-05 并发/幂等 | A/B：同意图不同 HTTP key 单 Version/receipt；同意图换源/目标/参数 409；跨 actor 隔离与新明确意图区分；Asset/Canvas CAS、锁序及永久删除竞争。A 同 journal 固定 Text key/Material；B 再验双 Worker 节点提交 | 必须真实 PG 并发，不能只测 hash 函数 |
| AS-06 故障恢复 | A：journal/orphan 准备、PUT/GET、领域写入/COMMIT 故障与真实崩溃，metadata/Version/引用/receipt 原子；源 Run 不回写。B 再验节点 Version+slot 原子/lease/取消。两者先查同 ID 收据，Canvas 单独恢复，pin/删除双顺序，明确失败不自动重调 | D1 inline 恢复证据只证明底层，不代替 promotion；Text 准备对象保护需新证据 |
| AS-07 权限/隔离 | A/B 四角色、撤权/停用、重放、源/目标/版本/游标 IDOR、Local/Server、迟到响应；A 主动所选正文 asset.read 共享边界确认；B 加媒体 GET 期间撤权 | PG/HTTP + 后续 Chrome；A/B 均未实施，媒体项保持 Blocked |
| AS-08 Review/Export 交接 | A/B 仅交付固定 Version 及可用性/Simulation，未开放能力正确禁用，正式导出仍依赖 Approved | Review/实际正式导出属 E1，A 不提前实现文本导出体系，不以保存等同审核 |
| AS-09 UI | A 安全纯文本预览/新建/追加/固定历史/Canvas 引用刷新，不按 HTML/脚本执行、不加载正文 URL；B 图片预览及对应链路。两者覆盖键盘/窄屏/焦点/长名称/故障状态 | 本轮无 UI 改动；实现时按 impeccable + Industrial Creative 检查，不重写画布 |

C02-04 最终仍要求既定连续两轮完整回归与独立 Chrome，不能将分散版本的专项拼接成通过。

## 9. 待批准决策与进入条件

| 决策 | 推荐审批内容 | 未批准时的处理 |
| --- | --- | --- |
| TR-01 | A 事后 Text 持久准备，Version/Material 引用/source/receipt 同 client 原子；B 事后共用核心，save-asset 再窄提取 Runtime 事务内发布；不建第二套框架 | C02-04 不实施 |
| TR-02 | 可信 locator、固定意图 key、源/目标进 hash、收据重放/冲突与固定 Version DTO；完整 DTO/URL 在实施前评审冻结 | 不开放写口；不以 HTTP key 代替语义身份 |
| TR-03 | 受信 promotion 继承 mock/source，所选内容资产共享范围明示；普通 manual/task 与 Storage gate 保持，不扩大生产 Fake 权限 | 来源/共享边界未批，Fake 资产化阻断 |
| TR-04 | A 首版仅显式选择的叙事 Text→UTF-8 txt；JSON/Boolean 仅读；B 维持 PNG/JPEG/image/save-asset；批准前仍沿 image-only 范围 | 非媒体仅已有输出基础与待批设计 |
| TR-05 | 终态 failed/cancelled Run 中 committed 且源 Node/Attempt succeeded、可读取的结果可由用户逐项另存；原 Run 不回写，不自动保存/重执行，不改变费用政策 | 替代原 succeeded-only 候选，批准前不开放 |

TR 是本文评审项，不是新增阶段号、已批准 ADR 或实施授权。本轮五项推荐与差异理由统一见 [分范围评审](c02-04-scope-gate-review.md)，TR-05 按产品方向替代原仅 succeeded 的待审建议，仍须技术范围批准与 AS 正反例证明。

实际进入条件仍为：D1 媒体/其余 DP 缺口及同版本两轮完整验收完成并经产品确认；本文接口、事务及 GD-02 细节审定；另行授权 C02-04 实施。媒体环境探索当前停止，未承诺部署方案或时间。E1/D2 不启动，D1 不关闭。

待批替代路径仅限 A：批准范围/契约/门禁例外 → 非媒体适用 DP/两轮及产品确认 → 另行授权 A 开发。B 仍需媒体资格；A 通过不代表 D1/C02-04 整包通过，不自动启动 E1/C03/D2。该建议尚未取代上段现行门禁。
