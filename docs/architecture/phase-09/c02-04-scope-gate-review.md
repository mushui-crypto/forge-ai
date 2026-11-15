# D1 策略落实与 C02-04 分范围门禁评审

## 2026-11-13｜原则批准后的开发前补证（最新）

下方为上轮范围审查快照。产品现已原则批准 A/B、A 仅叙事 Text→真实 UTF-8 Material、JSON/Boolean 只读、Simulation 保留、失败/取消 Run 成功节点用户主动另存及现有事务复用；**具体合同/接口/阶段门禁仍待正式确认**。本轮不重复可拆分性审查，仍按下方同一技术边界推进。

新增测试与同版双轮见 [C02-04A 最终门禁报告](c02-04a-development-gate-final-report.md)。固定资产 mock 输入 Simulation 丢失为 DP-06 必要失败，当前 **Blocked**，不能仅等待批准就启动 A。D1 整包与媒体仍 Blocked，AS 仍未实施；下方缺口已有证据更新时以最终报告为准，原历史结论不删除。

日期：2026-11-13（Asia/Shanghai）。**产品失败处理原则已确认；本文技术差异、范围及门禁建议待批。**

D1 维持 **Implementation Complete / Acceptance Blocked**，C02-04 维持 **Approved / Blocked by D1 + GD-02**；PNG/JPEG fail-closed。A/B 仅是 C02-04 内部待批准范围标签，不新增正式阶段，不授予开发或付费调用权限。E1/C03/D2 未启动。

## 1. 本轮落实范围

已将失败策略分类写入非冻结的实施计划、待审 DP 矩阵、风险清单及阶段说明；已归并 TR-01～05 决策。没有修改 Approved ADR、GD-02/R1 等契约原文、SQL、业务实现或历史证据。具体 DP 对照以 [待审矩阵顶部](acceptance-matrix.md) 为唯一详细表；[原策略提案](d1-acceptance-strategy-proposal.md) 保留为前次审查快照。

| 分类 | 落实到规划中的要求 | 生效边界 |
| --- | --- | --- |
| A 必须保留 | Output Commit 原子性；已提交 Batch 持久性和候选保护；稳定 outputId/固定 versionId；未知结果查询与受控恢复；引用保护、跨项目/模式授权；媒体解码硬隔离；计费/重试幂等；不可变历史、可信来源 | 现有机制全部保留。D1 未实现计费账本，不能声称已验证最终扣费/补偿幂等；其实现和验收归 D2/V1.1，不能成为 D1 提前建钱包的理由 |
| B 允许简化 | 不要求所有故障窗口都恢复原候选；确定未提交且无法恢复可以明确失败；用户主动免费再生成须新建可追踪任务；不因罕见故障增建恢复框架 | 产品方向已确认；GD-02/DP 具体判据及新任务入口仍待批，现有运行行为不变。保留已完成的恢复功能，缩减追加验收组合 |
| C 不允许简化 | unknown 不等于失败；不丢已提交候选；不自动重复付费调用；不绕过媒体硬隔离；不因平台承担成本降低数据正确性 | 超时/读失败/恢复预算耗尽/隔离条件缺失都不能单独证明不可恢复；unknown 或可恢复完整候选仍阻断或续传，不强写失败 |

明确失败前必须核对原 operation、batch/receipt、Attempt 与交付状态。只有权威证据证明未提交且无法恢复，才可依既有终态规则结束；保留原因/manifest/仍存在的候选，不新增“放弃完整可恢复结果”入口。已提交后损坏只记可用性异常，阻断新消费者，历史身份不改；仅可恢复同 digest 可信副本。免费新任务不能覆盖旧任务或冒充恢复，当前 Run/Node Retry 不解禁。

依据：本轮只读重取 Notion《V1.1｜商业化体系 PRD 与业务规则（草案）》2026-11-13 决策（page ID `411ac904-6c55-815e-8fed-e12e95fa1e19`），内容与上述边界一致。取消/批量部分成功结算尚未确认，主动保存有效节点输出不等于批准其收费规则。

## 2. A/B 技术可拆分性：有条件可拆，不能直接解锁

**推荐：允许评审 Text 最小 A 的独立开发门禁，B 继续等待媒体资格；当前两者均不实施。** 可拆分的是事后显式 Promotion 的输入准备路径；不是复制 Asset、事务或恢复系统。A 的批准范围须同时完成“Text 文件 Material 的生成与持久化”设计，不能把现有 43/43 非媒体测试当成资产化已经可用。

### 2.1 实际数据类型与游戏资产语义

| 输出 | 可信读取/固定定位 | A 首版建议 | 资产内容与限制 |
| --- | --- | --- | --- |
| Text `text@1` | 已有 inline 输出基础，可定位固定 outputId/Attempt/port/item | **唯一建议纳入的非媒体资产类型，待 TR-04 批准** | 用户明确选择游戏对白、设定或叙事文本，保存为 `text/plain` UTF-8 `.txt` Material；资产 type 使用现有 string 字段的待批取值 `narrative-text`，不增加冻结枚举。规格写明用途，target width/height/engine 可为 null、format 为 txt。不是可执行脚本、自动导入引擎或受结构约束的对白包 |
| JSON `json@1` 的对象/数组 | 已有 inline 提交/读取，仍可保留和查看 | **首版仅读取，暂不资产化** | 只有明确为游戏配置/结构化对白等且 profile/schema 经批准，才有资产语义。普通任意 JSON 不等于游戏资产；不得执行其中脚本、取 URL 或递归加载资源 |
| Boolean、JSON 标量/null、空白 Text | 保持 D1 值语义，不丢 false/null/空串 | 不创建独立 AssetVersion | Boolean 是控制/判定结果；空内容不因“输出合法”而自动成为资产。未来可随明确 schema 进入复合数据资产，当前不包装假文件 |
| PNG/JPEG `material.image@1` | 必须经真实媒体校验 | 仅 B | 复用已提交图片 Material，不重新生成/复制成功候选；隔离资格未过即关闭 |

A 的 Text 转换须保留原文本，不 trim/改换行后冒充同内容；拒绝空白、非法 UTF-8 往返（含孤立 surrogate）、不支持控制字符及超限，不静默清洗。沿用 D1 item/batch 上限并受更小存储限制约束；raw UTF-8 文件 hash 与 D1 canonical value digest **分别记录**，不能直接相等比较。用户读取可以有其他类型，资产化接口必须按批准 allowlist 拒绝它们。

### 2.2 七项技术问题的结论

| 问题 | 源码依据与结论 |
| --- | --- |
| 1. 能独立验证吗？ | 能，A 从 succeeded Attempt 的 inline Text 精确回读，确定性编码为文件，再走共用 promotion。B 从既有图片 Material GET/hash/完整解码后走同一提交核心。测试须在图片 gate 关闭时证明 A 成功、B 拒绝且无 decoder 调用 |
| 2. A 依赖未过媒体路径吗？ | 设计上不依赖 `stageMedia`、`decodeOutputImage`、媒体 isolation/admission；仍依赖真实私有对象存储、metadata、pin/清理保护。不能称 A 为“无存储路径”。源 Run 可含失败/未知媒体分支，A 只消费独立已提交 Text，不恢复或重调其他分支 |
| 3. tx-bound Asset Service 可直接复用吗？ | `ServerModeService.createAsset/appendAssetVersion` 与 `createPostgresRepositories(pool,{client})` 可复用写入及 CAS；**不能直接接收 inline 值**。AssetVersion.material 必填，append 与 Storage.linkVersion 仍拒绝 mock；须窄增受信内部调用边界，普通 manual/task 入口不放宽。A 只做事后另存，不需要先改 Runtime.commit |
| 4. 要迁移/改领域契约吗？ | Text 文件方案初步无需新表/字段；复用 Material metadata、引用、existing journal/receipt 和 AssetVersion.material。021 的 Text slot 继续 inline，**不回填 Material ID、不改其 image-only media CHECK**。不引入 inline AssetVersion/content 字段。当前首版 image-only 范围、Promotion DTO/允许类型及来源规则属于待批契约差异；若后续发现现有 journal 无法承载持久准备信息，先回审，不能擅自加迁移 |
| 5. B 会重复开发吗？ | 可信 source handle、semantic key/receipt、授权、Asset revision CAS、版本写入、引用、Simulation 与结果 DTO 共用。A 单独负责 Text→文件；B 复用既有图片 Material 并增加合格解码校验。B 的显式 save-asset 节点仍须另验 Runtime 同事务发布，不能由 A 事后另存代替 |
| 6. A 最小条件？ | 见第 4 节：先审批范围/接口/门禁；补齐适用 DP 与非媒体来源/引用缺口；A 开发后真实存储与 PG 事务、幂等/崩溃/权限验证；同版两轮回归与 Chrome。开发进入条件与功能退出条件分别登记，不要求先实现再批准开发 |
| 7. 若不拆分的原因？ | 没有证据证明图像解码与 Text 资产化技术上不可分割。当前阻断来自已批准 image/save-asset 范围及 D1 整包门禁，加上 inline→Material 缺口尚未实现，不是硬编码必须解码文本。若产品不认可文本资产价值、或不同意范围/门禁修订，就继续原顺序；不建设泛型资产转换系统来强行拆分 |

源码定位：[Asset/Version 形状](../../../src/infrastructure/repository/domain.ts)、[Server Asset Service](../../../server/src/modules/server-mode/service.ts)、[Storage](../../../server/src/modules/storage/service.ts)、[Provider](../../../server/src/modules/storage/provider.ts)、[021](../../../server/src/persistence/migrations/021_workflow_output_persistence.sql)、[Reader](../../../server/src/modules/workflow-runtime/output-reader.ts)。这是源码审查，未进行新增资产写入实验。

### 2.3 Text Material 最小准备与事务边界（待批设计）

现有 `StorageService.saveGenerated(client,...)` 已支持 txt/json，但不能照搬为 A：它每次分配随机 Material/key，I/O 在 client 调用中，引用 owner 固定 agent_run，mock 固定 false；Provider.inspect 只返回前 64 KiB header，现有 JSON sniff 会对 header 直接 JSON.parse。故它不是现成的 Workflow promotion 幂等准备器，尤其不能据此宣称任意 JSON 或 Simulation 直接可用。

建议只提取现有存储的校验/写入/metadata 原语，沿既有 **journal + orphan + receipt**：

1. 短事务先授权、规范化意图并锁 journal；有 receipt 先返回；无 receipt 则首次固定 source/value/schema digest、目标请求/spec 快照、编码规则、Material ID、对象 key、字节 hash/size 和 simulation，记录 orphan 定位。相同意图重放使用同一准备记录，不重新分配 key，也不持锁做 I/O。
2. 事务外用 create-only PUT 和有界完整 GET 验证 Text 字节；已有同 key 只接受同 hash。I/O 失败不产生 Version，原 committed Text 保留，后续按同意图查账/准备记录续传。不可恢复时记录失败，新的显式意图不复用已失败请求冒充成功；不调用模型。
3. 第二个短事务重新授权、锁同 journal、查 receipt、重读源和目标 Asset，完成 Material metadata、Version、关联/引用、source、receipt 与 journal 完成，**领域写入同一个 PoolClient 原子提交**。准备记录不是已交付 Version；不宣称 PG 与对象存储具有同一原子事务。
4. COMMIT 不确定查同语义收据和 Version。准备 orphan 的清理必须重查已提交 metadata/Version/引用和 pending journal 的 key；不能仅凭 marker 删除。验证前保持显式清理/自动清理未启用，保留对象到可判定状态；这是 A 的验收项，不沿用媒体清理证据冒充通过。

两次短事务只是复用既有日志的“准备对象→一次领域提交”，不是分事务创建两份 Version，也不是另建恢复 Runtime。B 的事后另存已有 Material 时跳过新文件准备；B 节点保存仍按 [原技术稿](c02-04-technical-review.md) 的 Runtime 事务边界处理。

## 3. 五项统一待批准技术决策

以下沿用 TR-01～05 评审编号；新推荐替代原稿的候选意见，不修改已批准范围。

| ID | 推荐审批内容 | 差异/批准前处理 |
| --- | --- | --- |
| TR-01 同事务边界 | A 只做事后显式另存，源 Run 完全只读；按 2.3 准备 Text Material，单 client 原子提交版本/引用/来源/收据。B 事后另存共用核心；B save-asset 节点再窄提取 Runtime 事务内发布，Version+slot+Node success 同事务 | 不为 A 提前重构 Runtime；不采用独立 Promotion Worker/第二套事务框架。锁序和删除竞争必须实证，尚未实现 |
| TR-02 接口与幂等 | 沿用原 POST/GET promotion 候选、Session/CSRF、可信 output locator 与固定 Version DTO。规范意图身份建议为 `(projectId, actorId, purpose, intentId)`，HTTP key 不作为唯一业务去重键；source outputId、目标种类/ID、expectedRevision、spec/changeNote、编码版本纳入 immutable request hash/准备快照。换目标或换源而复用意图必须 409，不能生成另一语义 key 悄悄成功 | 原稿把 target 纳入 key 的建议有“换目标变新操作”歧义，改为 key 固定意图、变化参数进 hash。成功重放先查 receipt 再做写 CAS，仍先授权。跨 actor 不复用他人的收据，新的授权用户操作是新意图；内部节点身份仍由原 operation/slot 派生 |
| TR-03 Simulation/信任 | source 来自 committed slot/batch/固定 snapshot；A 新 Material 继承 simulation，B 原 Material 必须一致，Version.material.mock 原样保留，Version.source 用既有 workflowExecutionId/可信 Task 关联。只允许内部 promotion 使用受信路径 | 不接受浏览器 mock/source/key/token；不开放 allowSimulation 开关，不伪 Invocation/usage。内容从 Owner/Editor 输出保存到 asset.read 可见资产会扩大可见范围：需用户主动确认所选内容共享范围，不自动复制 Prompt/配置，收据 GET 不泄正文；普通资产入口不放宽 |
| TR-04 首版类型/范围 | A 首版仅非空、合法、有明确叙事用途的 Text→UTF-8 txt；Text/JSON/Boolean 均可按既有权限读取，但后两者不据此取得保存资格。JSON profile 单独确认后增量评审；B 保持 PNG/JPEG/image/save-asset，不改现有节点 manifest | 这是对原 image-only 规划的待批扩展，不是 D1 已批准新输出类型。A 不新增 Text save-asset 节点/Revision；拒绝不支持类型且原输出不丢 |
| TR-05 失败/取消 Run 的有效输出 | 用户可从终态 succeeded/failed/cancelled Run 主动选择独立已 committed、源 Attempt/NodeRun succeeded、可读取且当前有权限的结果另存；同项目可信来源、类型与可用性校验不变。其他节点 unknown 不影响该已提交输出有效性，但不能恢复/调度未知支。原 Run/TaskRun/Attempt/outputs 全部不回写 | 替代原“只允许整体 succeeded”的待审建议。不自动另存全部候选、不改 Run 成功、不自动重生成、不改取消/部分成功计费。running/paused Run 的事后另存本次不开放；取消先于源发布则无可用源，发布先于取消则有效源保留。合规/安全封禁仍拒绝 |

TR-05 与 R1 “部分产物保留、整体任一失败则 failed”、固定历史及引用保护原则相容；是事后命令消费成功节点，不是让原 Run 的下游越过 all-parents-success。须补 failed/cancelled 正反例与 unknown 旁支例证；原规划中整 Run succeeded 的限制及权限/内容公开范围须随审批同步，不能仅改 UI 过滤。

## 4. 最小门禁建议：开发进入与验收退出分开

| 门禁 | 待批准要求 | 当前状态 |
| --- | --- | --- |
| A 开发进入 | 产品批准 Text 资产语义、TR-01～05、GD-02/R1 差异解释及 C02-04 分范围依赖例外；D1 非媒体适用 DP-01/03/04/05/06/07/08 与 DP-02 非媒体部分补证后按同版本完成两轮回归，由产品确认该范围可信基础。媒体 DP 保留 Blocked/移交 B，不把 D1 整包写 Closed | 未获范围/门禁批准，仍不可开发。43/43 不足以证明来源全矩阵、全引用根/部署兼容及两轮条件 |
| A 实现退出 | 在媒体 gate 关闭的真实存储+PG 环境证明：源读取/固定 ID、Text 完整字节回读、新建/追加与旧版不变、同意图跨 HTTP key 单 Version、同意图换源/目标 409、CAS 冲突、真实崩溃/COMMIT 查账、pin/删除竞争、Simulation/四角色/撤权/跨项目/模式、失败及取消 Run 成功源可另存、staging/unknown 源拒绝；新增 txt 不使用 decoder，B 继续拒绝。AS-01～09 的 A 适用项逐项证据，同版两轮+独立 Chrome | Planned / Not Run。AS-03 必须验 txt 对象存储，不因“非媒体”省略；AS-08 仅固定版本交接，Review/正式导出不提前实现 |
| B 开发进入 | 原 D1 媒体安全/交付适用 DP 通过、共用非媒体门禁及两轮回归证据，经产品验收；TR 接口/节点事务方案及 B 实施获准 | Blocked。硬隔离、完整 PNG/JPEG、实际资源预算/超时/故障关闭、媒体 GET 期间撤权及引用安全不得后移到生产 |
| C02-04 整体退出 | A/B 获批范围均达成对应 AS、共用代码整合回归且无安全/候选/未知结果缺口，产品验收。若产品只接受原图像范围，A 不增加新的交付前置 | 不能用 A 通过标 C02-04 全部通过；E1/C03 原依赖不自动放宽 |

**该门禁表是建议，不是当前生效状态。** 若不批准分范围，维持 D1 全部适用 DP + 两轮 → C02-04 原 image 首版的现行顺序。两条路线都不放宽媒体安全。

## 5. 冻结契约修订建议（仅差异清单）

| 原文/对象，均未改 | 所需解释或修订建议 | 是否需 ADR |
| --- | --- | --- |
| GD-02 已知恢复/失败矩阵；R1-03 恢复条款 | 确定未提交且不可恢复可失败；可恢复继续同 identity/同 checksum；unknown 核对且不自动重放；删除“各窗口必须最终成功恢复”的额外验收承诺，不删已有实现 | 在既有枚举/终态内初步可解释；需技术批准。如需放弃可恢复候选或改 unknown，另提最小 ADR |
| 原 D1→C02-04 整包门禁 | 若批准 A，明确允许非媒体适用项验收后仅开发 A；D1 整包/媒体状态不变。媒体项标 B Blocked，有明确归属，不伪装 N/A/Passed | 属阶段依赖变更，产品必须显式批准；不靠非冻结文档自行生效 |
| C02-04 首版 image-only / GD-02 promotion 输入边界 | 显式新增事后 Text 文件资产范围；输出 slot 不改、Version 必有 Material；不扩展 image/save-asset 节点 | 如需改冻结必填结构或节点 manifest 才另提 ADR/Graph 差异；本推荐避免该改动 |
| Promotion 请求/收据草案 | key 固定意图，源/目标进 hash；补准备对象的 durable 绑定、mock 信任和失败/取消 Run 选择；仍用原 journal/receipt，不改冻结 AssetOperationReceipt 枚举 | 普通接口评审；若现有持久字段/唯一键不够，必须回审追加迁移方案，本轮不加 |
| ADR P09-05/R1-05 权限与历史 | 保持历史不变；明确主动另存内容的 asset.read 共享范围、未知旁支不等于未知源、所有已提交候选受保护；保留原内容权限差异 | 现有 source 字段可复用；若扩大既有角色权限则需先审批最小权限差异，不默认为已允许 |

## 6. 最短路径、风险和仍有阻断

| 时点 | 可做的最少工作 |
| --- | --- |
| 现在 | 完成本轮文档/差异/测试用例设计和文档校验；可在后续明确授权下复跑既有非媒体测试补证，但不新增 Promotion 实现/路由/迁移，不把测试夹具演成正式资产功能。本轮结束即停止 |
| 范围/门禁批准后 | 先补 D1 非媒体门禁证据并申请分范围确认 → 开发共用事后 promotion + Text 文件 A → A 验收。若不认可文本资产价值，直接保留原路径，不为练基础设施开发 A |
| 媒体资格通过且获准后 | 补 D1 媒体最小必要证据与整包验收 → B 接既有图片 Material 和 save-asset 同事务发布 → C02-04 整体验收 → E1 → C03 Fake → D2 → 独立真实 AI 验收，各段另行授权 |
| 正式生产前 | 实际生产环境安全重新资格、容量/长压、部署/回滚兼容、备份恢复、监控与故障演练；清理启用前补齐保留政策/全部适用竞争，收费前补齐成功结算/失败补偿与账本幂等；安全的最小资格不能归入这些延期项 |

现存阻断：技术契约与门禁变更未批准；D1 非媒体来源/引用/兼容证据和同版两轮未齐；A 没有 Text Material 准备、受信 Simulation、Promotion 或 AS 证据；B 媒体资格/故障链缺口仍在；TR-05 及内容共享边界待批准。不存在“本文写完即可 Ready”的结论。

主要风险：A 仍有对象存储成本与 orphan/pin 竞态，不能把 inline 证据外推；新 Text→Material 可能低于图像主线收益，应由产品确认实际价值后做；缩减成功恢复组合可能增加平台重做费用，保留现有恢复、配额和未来免费任务预算；保存正文可能扩大成员可见范围，必须明示；JSON 长于 64 KiB 的 header sniff 不是完整解析，JSON 不纳入 A 首版；不在本轮修该存储实现或扩大格式审查。

本轮只校验文档链接、空白、变更范围与冻结文件未变；不产生新增功能、媒体或资产化测试通过声明。完成后停止，等待产品评审与批准。
