# C02-04A 开发门禁最终验收报告

> 后续修复（2026-11-13）：用户已授权 DP-06 最小来源修复，最新代码、回归与限制见 [修复报告](dp06-simulation-inheritance-fix.md)。下方失败结果和旧指纹完整保留为修复前验收快照；修复不解除 D1/C02-04 门禁，不回填旧 Operation/已提交来源，也不启动 Promotion。

日期：2026-11-13（Asia/Shanghai）。结论：**Blocked**。本轮仅补 D1 非媒体测试与非冻结验收文件；未授权 Promotion 开发，未改变 D1/C02-04 生效门禁。

产品已原则批准恢复策略收敛、A/B 分范围、叙事 Text 首版、Simulation 继承与失败/取消 Run 的有效输出主动另存。**具体接口、契约差异和进入门禁仍待正式确认。** 下列 A/B 是 C02-04 内部范围标签，不是新增阶段。D1 仍 Implementation Complete / Acceptance Blocked；C02-04 仍 Approved / Blocked by D1 + GD-02；媒体 fail-closed。

## 1. 基线、落实结果与阻断

开始时按历史算法重算 318 个文件，SHA-256 `0ef0db5d3c36dc8140494579bdb576efa9f3d65038d8bb7e06fa0a7f2e177523`，与历史 43/43 的最终指纹完全一致，原文件无增删改。见 [初始逐文件记录](d1-evidence/a-gate-initial-fingerprint.json)。这只证明内容相同，本报告的通过数来自重新执行。

本轮仅新增测试 `scripts/p09-d1-a-gate.test.mjs` 和双轮记录器 `scripts/p09-d1-a-gate-verification.mjs`；没有改 src/server、依赖、SQL、Approved ADR、GD-02/R1 原文或旧证据。已有大量未提交/未跟踪内容完整保留。最终同版/保护文件核对见第 3 节机器记录。

**必要阻断：固定 AssetVersion 输入的 Simulation 来源丢失。** 测试以现有 API 建立同项目、固定版本 `material.mock=true` 输入，使用 test-only server-tool 执行器产生 Text；实际 operation/batch/slot 均为 `simulation=false`，预期均为 true。mock=false 对照通过。[源码 prepareOutputOperation](../../../server/src/modules/workflow-runtime/outputs.ts) 当前只检查 local-mock capability 与上游 data-edge batch，没有继承固定资产输入的 mock 事实。该路径当前仅在隔离 Fake 装配执行，生产 Registry 仍未开放；这不消除其对 A 可信来源门禁的影响。

保留失败断言，**未修改业务代码修复**。不能由 Promotion 把 false 当真实来源继续保存，不能通过拒测 Simulation、缩窄已原则批准范围或重写历史 Batch 来制造通过。建议下一轮先明确授权最小 D1 来源修复并验证，已存在的错误标记候选应保留并阻断不可信消费，历史处理另行明确，不能本轮批量回填。

| 策略 | 本轮落实到待审文件的要求 | 当前实现/证据边界 |
| --- | --- | --- |
| 保留 | Output Commit 原子性、committed Output/付费成功候选持久与稳定 Operation/Batch/Output ID、未知核对、跨项目/IDOR、引用保护、事务/重试幂等、Simulation/历史、媒体硬隔离 | 机制未删；必要来源失败保持 Blocked。D1 无真实计费账本，本轮不证明扣费/退款正确性 |
| 调整 | 不要求每个故障窗口最终恢复原候选；仅权威证明未提交、没有可信已提交结果、原始结果不可恢复时可明确失败 | 无结果的 definitive 失败路径有测试；没有据此新增“放弃完整候选”入口、恢复状态或运行策略。冻结失败矩阵差异待确认 |
| 禁止 | unknown 直接当失败；删除已提交结果；自动再执行付费模型；借免费重生成关闭安全机制 | unknown 终态保护、禁止重新 dispatch、已提交候选保留直接补证；免费重生成的新任务/预算/账本留 D2/V1.1，不启动 |

暂时不可读、COMMIT 无响应、数据库不可用、恢复预算耗尽、媒体隔离不具备，都不能单独证明失败。查同 operation/receipt/Attempt/slots；已提交返原身份，可恢复续原结果，真正未知保持阻断。平台承担成本不改变上述数据要求。

## 2. 新增非媒体证据与 DP 对照

新增 **17 个子用例**；Node 总数还包含 1 个父测试。既有存储引用实验使用真实私有 TXT 字节和显式 fixture Asset/Version，**不是 Promotion 写入或 Text Output→Material→AssetVersion 已实现的证明**。源 Text slot 仍 inline、material_id=null；未运行媒体解码或付费模型。

| 证据组 | 新增验证 | 结果/范围 |
| --- | --- | --- |
| 稳定来源与重启 | Project/TaskRun→Execution/NodeRun→Operation/Batch/Output；固定 revision、snapshot/value digest；新 Definition head 不改旧输出；真实 API 子进程停止重启后回读相同 | 通过；到 Output 为 D1 证据，下游 Material/Version 为未来 AS 项 |
| 失败/取消 Run | 已提交成功节点可读取，失败节点无候选；原 Run/历史不变，重复写失败不能覆盖旧成果 | 两个正例通过；另存尚未实施。running/paused 不开放，未知源拒绝 |
| 来源与权限负例 | staged frozen ID/随机 ID/跨项目拒绝；Editor 撤权后旧 outputId 拒绝，Admin/Viewer 无正文；固定输入缺版本/已删除/跨项目拒绝 | 通过；正文共享后的 asset.read 权限仍须未来 AS 验证 |
| Simulation | 固定资产输入 mock=false/true 两组对照，检查 operation/batch/slot 三层 | false 通过；true 失败，是唯一失败子用例，父测试连带失败 |
| unknown/明确失败 | unknown 无公开候选、维护入口拒绝、终态不可强改且不执行；明确无输出失败不发布 Batch，保留原因，不自动重调 | 通过；未证明“所有 frozen irrecoverable 分支已实现”，不扩张终态策略 |
| 引用根 | material_references、asset_version_materials、Version 快照、tombstone、export snapshot、其他 pending operation 逐类阻止 retained cleanup；published inline Output 本身不可删/不可当 retained 清理 | 通过；静态根与通用 pin 竞争证据，不是全部根×全部故障穷举，也不是媒体 slot 资格 |
| 并发与重复 | pin 持锁→cleanup 等待，期间读字节；pin 提交后 cleanup 拒删；3 个重复 linkVersion 只得一 association/ref；反向 cleanup 先 deletion_pending→新 pin/get 拒绝，无悬空引用 | 通过；复用现有 StorageService/PG 锁，不引入第二套协调器 |

专项统计及两轮以第 3 节为准。此前探索版夹具问题已修正后再冻结基线；它们不算两轮验收，最终探索日志另存 [a-gate-exploratory.log](d1-evidence/a-gate-exploratory.log)。既有 43/43 覆盖第一槽 INSERT 故障整批回滚、COMMIT 已生效后显式注入回执异常查账、同身份恢复、双 Worker、容量与多类型。R2 的真实 OS 故障另列，不能把回执异常注入写成真实 PG 断网。

| DP | 调整前 → 本轮待审验收口径 | 当前证据与缺口 | A 门禁影响 |
| --- | --- | --- | --- |
| DP-01 保留/可延后 | 固定身份、版本、重启/兼容 → 不变；生产滚动切换/备份回滚演练延后 | 重启及固定 ledger 新证据；既有 Legacy/兼容断言随全量重跑。生产演练 Not Run | 适用非媒体证据；不将 Material 回填源 Text slot |
| DP-02 保留/归 B | 类型/容量与媒体真实校验隔离 → 非媒体不依赖 decoder，媒体仍硬门禁 | 43/43 类型容量重跑；2 项媒体跳过，硬隔离资格仍 Blocked；A txt 对象完整回读是未来 AS-03 | A 可独立设计；B 不因分范围获解锁 |
| DP-03 保留 | 单赢家、原子、fencing → 不变 | 现有多槽回滚、唯一 batch/receipt、同摘要恢复及旧 token 断言重跑；未新增事务实现 | D1 基础证据；不代替 Promotion 原子性 |
| DP-04 调整/可延后 | 所有窗口恢复原结果 → 已知可恢复按原身份续传；确定未提交且不可恢复可失败；unknown 仍阻断 | 明确无输出失败/unknown 反例通过；同身份恢复/回执异常/R2 重跑。R3 实际基础设施中断本轮 Not Run | 不强求穷举成功恢复；冻结矩阵出口仍待批准 |
| DP-05 保留 | 当前授权、IDOR、角色/撤权 → 不变 | 新正文撤权/跨项目/角色与既有权限 suite 重跑；媒体 GET 撤权留 B，保存扩大可见范围留 AS | 权限基础具备；不替代未来写入授权 |
| DP-06 保留，**失败** | 来源/Simulation/无伪费用 → 不变 | local-mock/data edge 旧断言重跑；新增固定资产 mock=true 继承失败；Version 继承未实现 | **直接阻断 A/B 共用可信来源** |
| DP-07 保留/调整/可延后 | 候选、unknown、引用/清理 → 保留；不强求所有故障原样恢复；自动清理上线/全组合延后 | 逐根和双顺序并发通过；未来 A journal/orphan/pin 需 AS 实证；媒体损坏链未过 | D1 现有能力补证，不虚构新 Promotion 引用证据 |
| DP-08 保留/待批 | 类型化成功及 D1 不造 Version → 不变；整包前置申请 A 范围例外 | 源链可读；TR 与接口整理完成；AS 全部 Not Run，具体门禁尚未批准且 DP-06 失败 | 继续 Blocked，不标 D1/C02-04 整包通过 |

详细历史断言保持在 [待审验收矩阵](acceptance-matrix.md)。生产延期只涉及部署/容量/备份/全故障组合，不包括实际启用媒体前的最小安全资格，亦不取消自动清理启用前的适用竞争验证。

## 3. 同版本两轮完整适用回归

两轮均为 **320 文件**，每轮执行前、逐命令及执行后 SHA-256 均为 `c81218003b6e6ca95caf31315210b91ea55c6ed57b1b76accdbc54970d8f176e`。`sameVersion=true`、`protectedUnchanged=true`；318 个原文件内容未改，仅新增两个测试/证据脚本。HEAD 为 `f58e61f71244885f058eb54b9604daa7e6c2eac4`，工作区未提交内容仍是候选的一部分，不能只用 HEAD 代表测试版本。

环境：Node v24.18.0、npm 11.16.0、macOS Darwin 25.6.0 / arm64、PostgreSQL 17.11、本机既有私有 RustFS/S3；沿现有夹具建立并清理独立测试库，Fake 执行器，无真实模型调用。

| 轮次 | Asia/Shanghai 起止 | 检查命令结果 | 代码一致性 |
| --- | --- | --- | --- |
| 1 | 2026-11-13 03:55:10 → 2026-11-13 04:00:53 | 19 退出 0，2 退出 1；未达全通过 | 前后及逐命令均同 hash |
| 2 | 2026-11-13 04:00:53 → 2026-11-13 04:06:34 | 19 退出 0，2 退出 1；未达全通过 | 前后及逐命令均同 hash |

以下数字为 **通过 / 失败 / 跳过**，所有 Node 测试 cancelled=0。D1-output 的退出 0 包含媒体跳过，不能解释为媒体通过。

| 检查/命令 | 第一轮 | 第二轮 |
| --- | --- | --- |
| `新增来源/引用：node --experimental-strip-types --test scripts/p09-d1-a-gate.test.mjs` | 16 / 2 / 0 | 16 / 2 / 0 |
| `非媒体专项：node --experimental-strip-types --test scripts/p09-d1-nonmedia.test.mjs` | 43 / 0 / 0 | 43 / 0 / 0 |
| `既有修复：node --experimental-strip-types --test scripts/p09-d1-fixes.test.mjs` | 17 / 0 / 0 | 17 / 0 / 0 |
| `D1-output：node --experimental-strip-types --test scripts/p09-d1-output.test.mjs` | 2 / 0 / 2 | 2 / 0 / 2 |
| `npm test` | 570 / 2 / 2 | 570 / 2 / 2 |
| `npm run test:postgres` | 278 / 0 / 0 | 278 / 0 / 0 |
| `npm run test:p09-c01` | 5 / 0 / 0 | 5 / 0 / 0 |
| `npm run test:p09-c01-g01` | 18 / 0 / 0 | 18 / 0 / 0 |
| `npm run test:p09-c02-01` | 18 / 0 / 0 | 18 / 0 / 0 |
| `npm run test:p09-c02-02` | 11 / 0 / 0 | 11 / 0 / 0 |
| `npm run test:p09-c02-03` | 28 / 0 / 0 | 28 / 0 / 0 |
| `npm run test:p09-b05-r1` | 21 / 0 / 0 | 21 / 0 / 0 |
| `npm run test:p09-b05-r2` | 25 / 0 / 0 | 25 / 0 / 0 |
| `npm run test:p09-b05-r4` | 1 / 0 / 0 | 1 / 0 / 0 |
| `node --experimental-strip-types scripts/p09-c02-03-browser.mjs` | 23 / 0 / 0 | 23 / 0 / 0 |
| `npm run typecheck` | 退出 0 | 退出 0 |
| `npm run lint` | 退出 0 | 退出 0 |
| `npm run build` | 退出 0 | 退出 0 |

新增专项每轮 18 项包含父测试：17 个子用例中 16 通过、1 个 Simulation 失败，父测试连带失败，因此统计 16/2/0；全量 574 项中的 2 个失败来自同一子用例及父项。没有发现第二个业务失败。R4 的 1 项封装既有 18 组负载场景及 60 秒受控持续负载，不是生产 SLA。两个新 MJS 的 `node --check` 与 `git diff --check` 两轮均退出 0；Lint 原范围不覆盖 MJS，未将其冒称新增脚本的 lint 证明。

Chrome 两轮各 23 项通过、无未捕获异常；交付目录仅保留本轮 browser-results.json 与两张截图，未将备份中的旧回归记录当作新证据。新结果分别存于 `d1-evidence/a-gate-round-1-Chrome/` 和 `a-gate-round-2-Chrome/`，执行器备份并恢复了原 C02-03 证据目录。旧 D1 证据也未覆盖。

两轮命令、UTC 起止、环境、逐文件 manifest、每份日志 SHA-256、退出码及测试数见 [a-gate-results.json](d1-evidence/a-gate-results.json)。报告日期使用 Asia/Shanghai，UTC 时间须加 8 小时。统计按每条命令展示，多个命令重跑相同测试，**不相加成独立测试总数**。

执行范围包括现有单元/集成/PG/权限/恢复、R1/R2/R4、C01/G01/C02、Chrome 及 Typecheck/Lint/Build。R3 需新建/重启 Docker PG/RustFS 故障设施，超出本轮非媒体补证边界，**Not Run**；媒体隔离未获资格的 2 项沿原脚本跳过，**B Blocked**。未删/跳过新增断言或降低原断言；未运行生产部署/真实 Provider/计费，不声称全环境回归完备。完整生效验收范围仍待产品正式审定。

三种结论严格分开：**非媒体值/提交专项通过 ≠ A 依赖门禁通过 ≠ D1 整包通过**。本轮新来源失败意味着 A 依赖门禁未通过；媒体未过和 R3 Not Run 意味着不能宣称 D1 整包验收通过。

## 4. TR-01～05 最终待确认开发契约

以下为具体待批准开发合同，无新 API 或业务实现。采用既有 [接口技术稿](c02-04-technical-review.md) 与 [分范围评审](c02-04-scope-gate-review.md)，不再增加架构方案。

| ID | 待确认的最终要求 | 实现前/退出时的边界 |
| --- | --- | --- |
| TR-01 事务 | A 仅事后主动另存。现有 journal/orphan 短事务先固定源身份、Material ID/key/raw UTF-8 hash/size 与请求；事务外 create-only PUT + 有界完整 GET。最终一个外层 withTransaction、同 PoolClient 和 tx-bound Service 原子提交 metadata、Asset/Spec/不可变 Version、association/ref、workflow source、receipt 与 journal 完成 | 不持 PG 锁做对象 I/O；对象与 PG 不声称分布式原子。失败不留下半个 Version；源 Output 保留。复用 ServerModeService/createPostgresRepositories/Storage 原语，不直接复用随机 key/mock:false 的 saveGenerated；不为 A 改 Runtime.commit。AS-02/03/05/06 再证 |
| TR-02 幂等 | semantic key 固定 `(projectId, actorId, 'post-run', intentId)`；源 project/execution/node/attempt/operation/batch/output/port/item、fixed definition revision 与 snapshot/schema/value digest 由服务端读取。outputId、目标 create 或 append/assetId、expectedRevision、spec/changeNote/编码版本进入不可变请求 hash/准备快照 | 同意图同 hash 跨 HTTP key 返回存档固定 assetId/versionId/receipt，先当前授权再查收据、先收据再新写 CAS。同意图换源/目标/参数 409；revision 冲突整体回滚、用户新意图重选，不自动换 key。COMMIT 响应丢失查同 key/receipt/Version，不再 append。仅丢响应不是失败证明 |
| TR-03 Simulation | 信任固定来源事实，不信任浏览器同形字段。Simulation 允许保存，始终 `true→Material.mock=true→Version.material.mock=true`，source 为受信 workflowExecutionId/Task 关联，详细 lineage 留 journal/ledger | 当前 D1 fixed-input 缺口必须先修复/验收，不在 Promotion 中“相信 false”。矛盾拒绝；无伪 Invocation/usage。普通 manual/task/storage 入口保持原安全约束。另存正文将按 asset.read 共享，用户须明确确认所选内容，不复制 Prompt/config/key |
| TR-04 类型 | 仅用户选择的非空合法叙事 `text@1` → 不改内容的 UTF-8 `.txt`/`text/plain` 实体 Material → immutable AssetVersion；目标资产 type 候选 `narrative-text`，规格表达对白/设定/叙事用途 | 空白、孤立 surrogate、未支持控制字符/超限拒绝，不 trim/改换行冒充同结果；D1 canonical value digest 与文件 bytes SHA 分开。JSON/Boolean 只读，不资产化。原 image/save-asset manifest 不扩展，PNG/JPEG 属 B；协议只保留类型扩展边界，不提前实现 |
| TR-05 失败 Run | 终态 succeeded/failed/cancelled Run 中，独立已 committed、当前可读取、NodeRun/源 Attempt succeeded 且来源可信的 Text，可由用户逐项主动另存 | 不自动保存全部，不把 Run/Task/Attempt 改成功，不回写输出/快照。未发布、unknown 源或不可用源拒绝；其他 unknown 分支不使已提交 Text 失效，也不执行未知分支。running/paused 本轮不开放；Run 取消/部分成功收费未由另存规则决定 |

接口定稿候选：

- `POST /api/v1/projects/:projectId/workflows/executions/:executionId/outputs/:outputId/promotions`。正文仅 `intentId/target/changeNote`；create 目标取 name、固定 `narrative-text` 和现有 SpecInput，append 取 assetId/expectedRevision 并核对叙事类型/规格兼容。Session/CSRF/Idempotency-Key 必须；拒绝浏览器 Material/key/hash/source/mock/版本 ID/token 及未知字段。作用域同时要求当前 Owner/Editor 正文权限与 asset.write，项目/源/目标全链归属校验。
- `GET .../outputs/:outputId/promotions/:intentId`。同 actor/意图/源及当前权限校验后读安全收据摘要，无写副作用、正文或存储 key。成功固定 `promotionId/outputId/assetId/versionId/assetRevision`；重放返回原 201/固定 Version，`replayed` 仅传输标记。401 会话、404 归属/权限、409 revision/意图冲突或源不可用、422 类型/输入、503 能力门禁。权限先于重放/返回历史收据。

浏览器意图应在首次发送前保存，刷新/网络重试沿用；同意图参数变化不可自动换 key。版本读取始终用 receipt 的 versionId，不追 currentVersionId。Canvas 关联未来复用既有 CAS 独立恢复，失败不重复创建版本。无需新表/迁移的结论仅为现有结构审查；若实际实现发现 journal 字段或唯一键不足，先提交最小差异，停止该变更，不擅自加迁移。

## 5. 冻结契约差异与批准事项

| 对象（原文未改） | 最小差异/需要确认 | 性质 |
| --- | --- | --- |
| GD-02 §4/§6 与 D1 DP-04/07 | 保留可恢复候选续原 identity/checksum；明确可证明未提交且不可恢复的失败出口，取消“各故障窗口必须最终成功恢复”的验收扩张；暂时受阻和 unknown 不变 | 具体失败矩阵技术批准；不是扩大免费自动重调 |
| Approved ADR P09-03 / R1-03 | 保留已暂存成功结果按 operation/checksum 恢复、不重模型、终态不复活；本提案不需要新增状态或改冻结领域必填字段 | 建议确认解释兼容，无需修改 ADR 原文。若批准内容要求丢可恢复候选/复活 unknown，超本提案且须先另批；本轮不实施 |
| 当前 D1→C02-04 整包门禁及 image-only 首版 | 正式记录只允许非媒体适用项通过后授权 A，B/整包仍 Blocked；首版叙事 Text 文件及 failed/cancelled 有效输出范围，E1/C03/D2 依赖不自动变动 | 产品已原则认可方向，**具体依赖例外和进入授权仍未取得** |
| GD-02 Promotion 接缝/接口、Simulation 与正文共享 | 确认 TR-01～05、固定意图 key/hash、Text 准备记录、受信内部 Simulation 路径与 asset.read 共享确认；不修改 MaterialRef/AssetVersion 必填形状或普通入口 allowlist | 接口/信任边界正式批准，不能靠待审文档生效 |

本轮没有证据证明必须改变 Approved ADR 才能完成最小 A，因此不把当前结论命名为 Requires Contract Approval 来掩盖真实测试失败。**主结论是 Blocked**；来源失败闭合、两轮通过后，仍须确认上表契约和门禁，才能申请 Ready for Approval。

## 6. C02-04A 门禁逐项结果

| 门禁 | 本轮判断 | 依据/剩余动作 |
| --- | --- | --- |
| 产品范围 | 原则满足，具体合同待确认 | Text 叙事文件唯一资产化类型，JSON/Boolean 只读；不再评审其他类型 |
| D1 非媒体持久化 | 值/提交专项通过；整体必要证据未全过 | 原子、回执、恢复有现版证据；DP-06 阻断 |
| Output 来源 | **Blocked** | 固定资产 mock=true → Text simulation=false，不能称全链可信；到 Material/Version 仅待开发合同 |
| 引用保护 | D1 现有必要补证通过 | 静态根、双顺序 pin/delete、重复引用与撤权；新 Promotion 准备根归 AS，未伪造 |
| 事务边界 | 方案与现有架构兼容，待批准 | 单 client、现有 journal/receipt；写入一致性实证归未来 AS |
| Promotion 幂等 | 合同已明确，待正式确认 | 固定意图、请求 hash、CAS、收据查询；Not Implemented |
| Simulation | 规则明确，**实现依赖失败** | 需先最小 D1 修复；未来 Material/Version 仍须 AS |
| 失败 Run 产物 | D1 可读候选补证通过，另存合同待确认 | failed/cancelled 成功节点保留；没有资产化或修改 Run |
| 完整回归 | **未达到同版两轮全通过** | 第 3 节实际执行记录；失败断言保留，媒体/R3 不冒充通过 |
| 安全边界 | A 设计独立，B 继续 Blocked | A 不调用 stageMedia/decoder/隔离准入；现阶段没有 A 实现证据，B 硬隔离不降级 |
| 契约变更 | **Pending Approval** | 原则批准不等于接口/依赖例外/实施门禁正式批准；冻结原文未动 |

## 7. 下一轮最小任务与停止点

1. **先申请窄范围 D1 来源修复授权**：仅固定输入 Simulation 继承及必要正反例，保留现有事务与 immutable ledger；明确不可信旧候选的保留/阻断处理，不批量覆盖历史。不启动 Promotion。
2. 修复后重新固定版本，重跑必要来源与现有两轮适用回归；任何业务/测试逻辑变化都使本报告双轮失去最终候选资格。通过后复用本合同申请产品确认 TR-01～05、GD-02 失败判据与 A 依赖例外，不再启动新架构审查。
3. **仅在 A 正式授权后**：实现可信 Text resolver/窄内部事务适配、现有 journal/receipt 幂等、真实 UTF-8 Material 准备与一个领域事务 create/append Version+来源/引用，再接显式用户选择/固定版本 Canvas CAS；按既有 AS-01～09 的 A 适用断言验收。同意图/响应丢失/冲突、权限/来源/清理竞争是退出条件，不是假装开发前已有写入证据。
4. **等待媒体资格及单独授权**：B 接既有 PNG/JPEG Material 与原 save-asset 节点同事务发布，保留 fail-closed；完成 C02-04 获批整体范围后再依次申请 E1 → C03 Fake → D2 → 独立真实 AI 验收。
5. **正式生产前**：实际部署的安全资格、容量/长压、部署/回滚、备份恢复、监控告警；清理启用前的保留政策/适用竞争；收费前的交付结算与补偿/调用幂等。不建新的大型框架，不把媒体最小安全门槛推到上线后。

本轮完成后停止，等待产品评审和最终授权。没有提交、推送或合并；没有 Promotion 业务逻辑、API、数据库迁移、媒体资产化或后续阶段开发。
