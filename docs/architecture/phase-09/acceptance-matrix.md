# Phase 09 验收矩阵

## 2026-11-17｜Image Promotion 当前矩阵

| 验收或准入 | 状态 | 证据与边界 |
| --- | --- | --- |
| P0-02D 隔离工程验收 | **Completed** | [七项硬门禁](p0-02d-l2-acceptance/02-evidence-reuse-matrix.md)均为 Passed (Isolated Fixture)，[PR #33](https://github.com/mushui-crypto/forge-ai/pull/33) 已合并。 |
| 本地开发与功能联调 | **Allowed** | P0-03 可继续联调，保留 Linux 隔离 Worker、项目授权及失败关闭。 |
| L2 正式生产发布 | **Pending Deployment** | 目标环境等效性和发布授权待确认，生产流量继续关闭。[目标部署核对](p0-02d-l2-acceptance/08-production-deployment-checklist.md) |

下表及后续段落中的旧 Image Promotion 门禁结论属于各自验收快照。

## P09-D｜AI 模型调用基础安全控制

本节记录基于 main `a215657` 的本地拆分候选，等待产品确认。仅使用隔离 Fixture 和可计数的 Provider 替身。逐条覆盖 Canvas 去背景直调、Workflow 文本和图片、Agent 规划、Runner 模型工具及后续步骤、Game Director，并盘点其余直接调用入口。画布触发 Workflow 也要从正常入口走通。旧 Gateway 路由与退役路径验证零派发。

| 编号 | 隔离 Fixture 断言 | 状态 |
| --- | --- | --- |
| P09-D-01 总开关 | 关闭或配置无效时，各 HTTP 入口、已排队任务和 Worker 到达实际派发点均为零调用。开启时合法请求到达替身一次。退役路径零调用。 | 通过（隔离 Fixture） |
| P09-D-02 幂等与未知 | 同键同内容并发仅一次派发，成功回放原结果，同键不同内容冲突。注入超时、断连、响应或提交回执丢失，模拟 Worker 接管及重启，结果未知的原操作累计调用数不增加。已知结果只复验本地提交恢复。 | 通过（隔离 Fixture） |
| P09-D-03 基础并发 | 用阻塞替身在多入口并发发起不同操作，实际在途峰值不超过配置值。满载请求未触达替身。结束、失败或取消后槽位可用，原未知操作仍不可自动重派。 | 通过（隔离 Fixture） |
| P09-D-04 调用日志 | 核对来源、模型、执行状态及可用用量与替身回执一致。缺失用量保持空值，未知状态及可用请求 ID 可追溯。新增日志无密钥或完整请求／响应正文。 | 通过（隔离 Fixture） |
| P09-D-05 现有权限 | 未登录、跨项目、撤权后的直接和队列派发零调用。合法操作、已有历史读取与项目隔离通过回归。 | 通过（隔离 Fixture） |

用户权限分级、账户余额和钱包、余额扣减、积分计费、充值、套餐和会员权益、用户级预算均移出 P09-D 验收。真实图片 Promotion 保持 **Blocked**。工程证据见 [P09-D 验收报告](p09-d-acceptance-report.md)。

[2026-11-15｜本地集成验证](post-pr5-integration.md)记录本地提交、隔离验证及仍生效的发布门禁。

## 2026-11-14｜现行 P0-02 验收矩阵

| 验收 | 状态 | 当前影响 |
| --- | --- | --- |
| P0-02A 基础故障安全 | **Passed** | 既有实机 Crash 与本地专项覆盖九项 L1 断言。应用侧防重通过；供应商账单对照 **Not Verified**。 |
| P0-02B 生产级 OOM 隔离与恢复 | **Deferred** | 历史 OOM 隔离 **Partial**；端到端恢复 **Not Verified**。 |
| 生产图片 Promotion 发布 | **Blocked** | 等待适用生产门禁和发布批准。 |
| D3 正常 Server 真实 Provider | **Passed** | 同 Run 的 Invocation、用量和 Output 已验证。 |

[九项判定、证据范围与补证步骤](p0-02-l1-personal-acceptance.md#p0-02a-现有证据复核) · [D3 记录](d3-normal-server-integration.md)。下方旧门禁状态为历史，冻结约束继续适用。


> **2026-11-13 复审：** D2 首个真实 Text 开发范围 **Accepted / Closed**，真实 Provider 已验证。正常 Server 创作入口仍开放，生产发布 **Blocked**。现行范围和依赖见 [D2 最终验收](d2-final-development-acceptance.md)及[阶段收口](phase-09-closeout-review.md)。下方冲突的旧状态及旧事后审核门槛为历史，事后 Approved 前置已 Superseded。

> C03 Development Acceptance **Accepted / Closed**，同 Run Chrome 5/5。预置可执行 v2 Definition，正式 UI 从 Canvas 绑定开始。E1-B / Review 继续 Deferred，生产发布 Blocked。 [C03 最终验收](c03-final-development-review.md)。下方复审与原记录保留为历史。

> **C03 复审（2026-11-13）：** C03-ENG 以固定版本 Text 非审核导出为当前交付范围。E1-B / Review **Deferred**，事后审核、Approved 和 Review ID 作为交付前置均 **Superseded**。Text API/PG 闭环通过，C03 保持开放，待确认 v2 入口并补同 Run Chrome 串联。 见 [C03 最终开发验收复审](c03-final-development-review.md)。下文相关旧门禁保留为历史。

## 2026-11-13｜D1 开发关闭与 C03 Text 证据

D1 **Accepted / Closed**，沿用适用 DP 证据。旧二进制回退归发布验收，图内 save-asset 独立待批准。C03-ENG Text 最小闭环 **Pass（部分链路）**。C02-04B 开发 **Accepted / Closed**、生产 **Blocked**，P0-02 **Open**。 [D1](d1-final-development-review.md) · [C03 Text](c03-text-fake-acceptance.md)

## 2026-11-13｜现行规则：开发验收与生产发布门禁

产品负责人已批准，适用于 Phase 09 后续验收。开发验收允许复用范围、环境及候选版本适用的真实集成证据；记录适用范围、版本可追溯限制及缺口。新改动按影响补充必要验证，不把固定轮数、无关全量回归或高成本极端故障注入设为默认开发退出条件。必要业务证据缺失仍须记录并补证；历史 Fail、Not Verified、Skipped 和中止结果不改写。生产门禁独立判定，生产发布须通过适用的安全门禁并另获授权。

| C02-04B 开发退出条件 | 结论与既有证据 |
| --- | --- |
| 正式 Worker 接线及真实 PNG/JPEG API 请求 | Pass。真实 API 经正式 ingress、broker 和 decoder，两种格式均返回 201；见 [Mac＋Vultr API 验收](d1-evidence/c02-04b-runtime/b1-mac-vultr-acceptance.md)。 |
| AssetVersion、持久 Receipt、来源关系 | Pass。既有 PostgreSQL 联查和刷新回读证实版本、收据、来源与 Material 关联。见 [API 验收](d1-evidence/c02-04b-runtime/b1-mac-vultr-acceptance.md)及 [Chrome/PG 集成证据](d1-evidence/c02-04b-runtime/final-integration-2026-11-13/README.md)。 |
| 幂等、重复操作保护 | Pass。真实重试返回原版本，Chrome 连点只发一次 POST；跨 API 重启幂等见[实现专项记录](c02-04b-promotion-implementation.md)。 |
| 真实 Chrome PNG/JPEG 操作 | Pass。创建、打开版本、刷新恢复和防重均已验证，限已记录集成配置；保留早期超时。见 [Chrome/PG 集成证据](d1-evidence/c02-04b-runtime/final-integration-2026-11-13/README.md)。 |
| Text Promotion 无回归 | Pass。沿用 Text 专项和真实 Chrome 后续成功记录，限已记录集成配置；保留早期失败。见 [Text 补证](d1-evidence/c02-04b-runtime/final-text-p0/README.md)。 |
| 既有 Worker 安全资格 | Accepted。复用 [S01–S08 产品确认](d1-evidence/c02-04b-runtime/final-gaps.md)，范围为独立 Worker。 |

**Development Acceptance：Accepted / Closed。Production Release Gate：Blocked。** P0-02 Worker Crash **Pass**；decoder OOM Isolation **Partially Verified**；decoder OOM End-to-End Recovery **Not Verified**；P0-02 Production Safety Gate **Open**。见 [Phase 09 状态总表](acceptance-status-2026-11-13.md)及 [生产补证方案](p0-02-decoder-oom-acceptance-plan.md)。

开发验收不再以 MemAvailable 768 MiB 为固定通过线，PSI 非零或单次健康探测失败也不自动否决整个任务。异常仍须记录并判断业务影响和证据覆盖。实际故障注入仍执行当前宿主机准入及安全停止；阈值调整须依据实测资源数据另行评估和批准。

项目权限与撤权、Worker 隔离、decoder 256 MiB / 32 PID、parent slice 512 MiB / 96 PID、零 Swap、执行 30 秒和终止后最多 2 秒清理（接单起算最多 32 秒）、对象 SHA-256 和长度校验、AssetVersion 不可变、Receipt 唯一、PostgreSQL 事务原子性、跨重启幂等及失败关闭均继续执行。

**以下为历史记录。** 旧 B1、C02-04B 集成门禁及默认双轮回归规则保留用于追溯；与本节冲突的开发验收条款以本节为准。其他业务依赖与生产安全要求继续适用。

## 2026-11-13 产品批准媒体 GET 请求级授权

**当前准入为 B1 Approved for Development。** 请求级授权和对象完整性已通过真实 D1 专项。C02-04B 为 In Progress / Blocked for Final Acceptance，PNG/JPEG Promotion 已接线，Chrome PNG/JPEG、Text 及 P0-02 Worker 崩溃均通过；P0-02 decoder OOM 仍 Not Verified，是 C02-04B 唯一剩余最终验收阻断。见 [最新状态与证据时间线](acceptance-status-2026-11-13.md)。下方早期状态保留为历史检查点。

媒体 GET 的撤权项以 PostgreSQL 授权检查点与撤权提交的顺序判定。授权先完成的请求允许完成媒体读取。撤权先提交的新请求、并发请求或重试须拒绝，响应不得通过缓存复用。完整性仍须以可信 DB SHA-256 与长度校验，失败不得交付媒体或产生成功资产化收据。

批准来源为产品负责人本轮指令《P09-C02-04B B1 门禁修订与最终缺口补证》。原条款、历史结论及证据保留在下文。见 [契约修订与最终门禁复审](c02-04b-b1-final-gate-2026-11-13.md)。

## 2026-11-13 B1 门禁调整与结果

| 项目 | 原阶段 | 当前阶段与状态 | 证据和触发条件 |
| --- | --- | --- | --- |
| P0-01 监控不可用时 Fail Closed | B1 开发准入 P0 | B1 开发准入 P0，Pass | [Vultr 启动前与运行中原始证据](d1-evidence/c02-04b-runtime/b1-monitor-final.json)，本轮沿用 |
| P0-02 Worker 故障期间主 API 健康请求持续可达 | B1 开发准入 P0 | C02-04B 集成验收 P0：Worker 崩溃 Pass；decoder OOM Not Verified | 产品负责人批准调整。接线完成且存在可确认的真实 FORGE AI API 后，覆盖带任务 Worker 崩溃和 256 MiB 子组 OOM。逐次记录 HTTP 状态、耗时及连接失败，和故障、退出、清理及服务进程状态对齐 |
| 媒体消费者开发准入 | B1 开发准入 | B1 开发准入，仍有 Not Verified | GET 期间撤权的直接证据缺失，已提交媒体对象内容篡改的端到端拒绝证据待核实。见 [B1 复审](c02-04b-b1-admission-review-2026-11-13.md) |

历史行和原始运行记录保留。

## 2026-11-13｜E1-A 产品关闭与 Media Worker 待验收条件（当前）

> **OD-03 修订（2026-11-13，产品负责人批准）**：仅 C02-04B 独立 PNG/JPEG Worker。监管接受并开始执行启动请求时，以单调时钟固定绝对截止。启动、读取、结构/CRC、完整像素与元数据检查共用 30 秒。到期禁止成功并立即整组终止。清理同时受终止后 2 秒和请求起算 32 秒上限约束，仅用于回收与确认。超窗锁定执行名额和隔离环境，记录安全事件，人工处理。超时、取消、异常退出均不可成功。实际越界样本判失败。下文旧数值保留为历史或独立 Worker 范围外的 D1 约束。


**E1-A Accepted / Closed；产品验收日期 2026-11-13。** 产品负责人基于既有 17 业务场景、测试运行器 18/18、Chrome 8/8，以及 Typecheck/变更文件 ESLint/Build 和 67 字节真实下载证据正式验收。本轮不重跑 E1-A，不修改旧证据或结果；这是产品关闭，不代表代码提交、推送或合并。下方 Ready for Product Acceptance 为历史技术交付状态。

已有 E1-A 验收记录仍在本文件后续“E1-A 实施后专项验收”节；[专项日志](e1a-evidence/special-tests.log)、[Chrome 实际文件结果](e1a-evidence/browser-results.json)、[原始检查快照](e1a-evidence/checks.json)全部原样保留。

C02-04A Closed；C02-04B Blocked；D1 非媒体通过、整包未关闭；E1-A Accepted / Closed；E1-B/Review Deferred；G03 Planned。

### Media Worker 最小安全验收（只定义，全部 Planned / Not Run）

使用获授权 Linux 测试机及合成夹具，先证明环境隔离能力，再验证 Worker 原型；本轮无环境探针、解码、故障注入或部署。候选上限不是已验收值，既有 256 MiB 单解码器/10 秒及其他安全边界不放宽。

| 项目 | 未来最小条件 / 必留证据 | 本轮状态 |
| --- | --- | --- |
| 正常 PNG | 实际对象 GET 后 hash/size 一致，完整解码完成，格式/尺寸与夹具及权威引用一致；结果绑定原 request/source/policy 指纹 | Planned / Not Run |
| 正常 JPEG | 同上，实际格式为 JPEG；不能只凭扩展名/MIME/header 或 metadata 判成功 | Planned / Not Run |
| 伪造格式 | 假扩展名/MIME、PNG/JPEG 签名伪造或不支持格式均拒绝；真实解码格式与声明不符拒绝 | Planned / Not Run |
| 字节/像素边界 | 候选 20 MiB/33,000,000 px 的等值和 +1；继续保持既有 16,384 px 单边限制；不降采样后冒充原文件通过 | Planned / Not Run |
| 损坏/截断 | 合成截断/损坏及实际 GET hash/长度不符拒绝；若已知 decoder 无法拒绝某类尾随异常，登记缺口，不能弱化验收 | Planned / Not Run |
| 硬内存/PID | 在专属子组用受控合成分配/任务耗尽触发限制，记录限值读回、成员 PID/TID、memory.peak/events、pids.events 和退出；不能以 RSS/heap 单测替代 | Planned / Not Run |
| 超时/取消 | 完整解码继续使用既有 <=10 秒 deadline（内部 decoder 9 秒）；挂起/阻塞时外部控制器终止整组，确认无残留进程、permit 可重新获取 | Planned / Not Run |
| 崩溃隔离 | Worker/decoder SIGKILL/OOM 后对照主服务进程仍存活、健康请求持续可达；其响应是否可接受由目标环境明确记录，不仅看 Worker 退出码 | Planned / Not Run |
| 权限撤销 | GET 前撤权拒绝读取；GET 中撤权后禁止返回成功/交付字节；未知项目/跨项目和不可信 locator 拒绝；不靠长期签名 URL 授权 | Planned / Not Run |
| 不产生业务副作用 | 所有失败/unknown/unavailable/取消后无新增正式 Material/AssetVersion、无成功业务 Receipt；原型仅只读安检，不有这些写权限 | Planned / Not Run |
| 成功结果真实性 | 非零退出、截断/超长 stdout、缺字段、旧 request/hash/policy 指纹或未完整解码不得返回 verified；Worker verified 也不是业务提交 Receipt | Planned / Not Run |
| 恢复/重试 | 复用原媒体引用/摘要；重试重新做当前权限、对象完整性、完整解码及隔离资格检查，不能凭旧 verified 或重启自动绕过；无付费重生成 | Planned / Not Run |
| 环境不可用 | 缺 delegation/controller/监控/配额、限值写入或读回失败均拒绝准入；证据必须指明实际 Linux/内核/依赖/配置指纹 | Planned / Not Run |

上述仅是环境与独立安检原型的最小清单，不代表 C02-04B Promotion/Runtime 集成已实现或通过；后续 B1 的版本提交、权限、原子性、来源、幂等及浏览器专项仍须单独授权与验收。参数差异、准备顺序和未满足项见 [既有 B 计划](c02-04-workflow-results-asset-integration-plan.md#2026-11-13c02-04b-media-worker-最小环境准备方案待确认)。

---

## 2026-11-13｜C02-04B 最小准备范围确认（当前）

## E1-A 实施后专项验收｜2026-11-13

**产品已授权独立开发并批准 Text 非媒体依赖例外。** 本地 Implementation Complete / Ready for Product Acceptance；未产品验收或 Closed。Review 已延期，无 Approved/Review ID 门禁；C02-04B Blocked、D1 整包未关闭、G03 Planned。下方旧 Planned/Not Run/Pending Approval 表为历史，本节记录本轮真实结果，不改历史证据。

隔离本机测试数据库，真实 PG + API + Fake Worker 完成 Workflow→Promotion→Version→Export→下载；没有付费模型或对象存储调用，未运行无关全量测试。

| 必须验收项 | 实际断言 / 对应专项子场景 | 结果 |
| --- | --- | --- |
| Text AssetVersion 正常导出/下载 | 01：真实 committed Text→Promotion→prepared→ready→HTTP 200；无 storage_key | Passed |
| 无 Review/Approved 仍可导出 | 01/03：reviews=0、快照 reviews=[]，不要求 Review ID，不改正文 | Passed |
| 固定版本 | 13：currentVersion 指向另一份不同文本的 v2，旧 Export 仍返回原 v1 字节和版本 ID | Passed |
| UTF-8/大小/SHA-256 一致 | 02/09/16：中文/emoji/CRLF/LF/制表符/尾空格完全一致，size/hash/content 矛盾拒绝，安全文件名/MIME/附件 | Passed |
| Simulation 来源保留 | 03/09：sourceSnapshot、generate/下载元数据保留 mock 与 Workflow/Output/Promotion 身份；mock 矛盾拒绝 | Passed |
| 跨项目拒绝 | 06：跨项目 source/Export/generate/download 与错配 Version 拒绝 | Passed |
| 四角色及撤权 | 05/07/08：Owner/Editor 可创建/生成/下载；Admin/Viewer 只读记录；撤销成员/Session 后拒绝，写请求需要 CSRF | Passed |
| 重复与并发 | 04：8 个同键并发创建只一记录，6 个生成只同一个 file.id/3 条状态历史，异载荷冲突 | Passed |
| 响应丢失恢复 | 10/11/16：ready 写入故障整事务回滚；真实代理丢弃已提交 create/generate 响应后原 ID/文件恢复；下载中断重试；不新增 Version | Passed |
| failed/cancelled Run 有效 Text | 两个独立 14 子场景：成功节点 committed Text 显式资产化后可导出，父 Run 终态不回退 | Passed |

额外同范围边界：12 验证导出不修改原 Asset/Version；15 拒绝 ZIP 生成与无 Promotion 收据版本；16 拒绝生成请求中注入正文/来源覆盖。

**统计：17 个业务子场景全部通过；Node test runner 18/18（含父级容器），0 失败、0 跳过、0 取消。** [最终日志](e1a-evidence/special-tests.log)。早期夹具读错 nodes 投影以及取消命令读/写间 Revision 竞争已修正，仅对明确 REVISION_CONFLICT 重新读取并提交 CAS；未改 Runtime/取消机制。[修复前候选日志](e1a-evidence/special-tests-candidate.log)保留，不作最终通过证据。

### 真实 Chrome Server Mode 验证

[B1–B8 全部通过](e1a-evidence/browser-results.json)：真实 UI 选择既有版本与 Simulation；键盘 Tab 可达导出；鼠标生成并持久化 ready；Chrome 真正写入下载目录；重复 UI 意图不新增记录；页面刷新恢复下载；390px 无横向溢出；成员撤权后显示失败且无新文件；无浏览器异常/Review/额外 Version。

实际文件 `叙事文本.txt`：**67 bytes**，SHA-256 **df4f13b0d3db40c28e8bdbff557e5c84dbadb3fab58be3d95d19d51969b800f1**。下载字节与 PostgreSQL payload 原文完全一致，Simulation 在记录/响应而非正文中标记。[桌面截图](e1a-evidence/text-export-desktop.png)、[390px 截图](e1a-evidence/text-export-narrow.png)。测试 Session 与临时数据库均清理，证据不保存 Cookie/CSRF/凭据。

Typecheck 通过；仅变更业务文件 ESLint 通过；`npm run build` 通过（[日志](e1a-evidence/build.log)）。[同版源码哈希](e1a-evidence/source-hashes.json)。命令：`npm run test:p09-e1a` / `npm run test:browser:p09-e1a`；没有全量测试、媒体资格测试或 G03。证据只支持本地 Text 切片技术验收，不代替产品正式验收、C02-04B/D1 整包或生产保障。

---

## E1-A 专项验收计划｜2026-11-13

Review 事后资产审核延期；此前 PC-05/第 5 项“正式导出仅 Approved”及矩阵 13 的事后审核要求对 E1-A **Superseded / Deferred**，历史用例和执行中必要审批继续保留。E1-A / E1-B 仅候选范围标签；E1-A 尚未开发/验收，阶段依赖例外 **Pending Approval**，不能由下表自动变更为 Ready。

所有下列项目为 **Planned / Not Run**；本轮不运行测试、Typecheck、Lint 或 Build，不新增测试脚本，不重跑既有历史验收。

| 专项 | E1-A 开发后必须验证的断言 | 状态 |
| --- | --- | --- |
| Text AssetVersion 正常导出 | 显式资产化 Text 的指定版本可生成并下载 original UTF-8 .txt；非 Text / 未资产化结果不被误接入 | Planned / Not Run |
| 无 Review 仍可导出 | 无 Review/ApprovalAction、非 Approved 均不成为创建/生成/下载的门禁；无需 Review ID，不自动创建 Review 或改 Run | Planned / Not Run |
| 固定版本导出 | 选择旧版后即使 currentVersionId 变化仍导出原版本；服务器核对 project/asset/version/material 关系 | Planned / Not Run |
| Material 字节与 SHA-256 | payload.content 按 UTF-8 输出，大小/SHA-256 与 Material 一致；中文/换行原样保留；缺失/损坏/元数据矛盾拒绝 | Planned / Not Run |
| Simulation 来源 | Export 快照、下载元数据和 UI 保留可信 simulation/mock；不改原文、不冒充真实 Provider | Planned / Not Run |
| 跨项目访问拒绝 | Session/项目/资源归属校验贯穿创建/生成/下载，不泄露其他项目记录和正文；撤权后拒绝 | Planned / Not Run |
| 四角色权限 | 沿现行 policy：Owner/Editor 可创建/下载；Admin/Viewer 可读允许的安全记录但不可创建/下载；不泄露 Prompt/config，不扩大角色权限 | Planned / Not Run |
| 重复请求及并发 | 同键同请求重放、异载荷冲突，并发不会生成重复权威 Export 或漂移版本 | Planned / Not Run |
| 响应丢失恢复 | 创建/文件就绪响应丢失后按既有固定身份/持久收据找回；不重新资产化、不重新调用模型、不把未知结果当成功 | Planned / Not Run |
| failed/cancelled Run 有效产物 | 成功提交节点的已资产化 Text 仍可导出；未成功提交节点不混入；不改原 Run 终态 | Planned / Not Run |

上述专项不包含媒体资格、ZIP、复杂审核或真实付费模型；不自动要求本轮/后续无关全量回归。A 继续 Accepted / Closed，B Blocked，D1 整包未关闭，G03 Planned，E1/C03/D2 未启动。范围及文件依据见 [E1 影响矩阵](asset-integration.md#e1-text-export-范围与审核依赖排查2026-11-13)。

---

依据本轮产品状态确认及 Notion 路线图：A 已正式关闭；B0/B1 是 **待产品确认的工作拆分**，本轮未开发或测试。详细映射、每项 B0 的复用/代码影响/最小验证与准入条件见 [B 最小方案](c02-04-workflow-results-asset-integration-plan.md)。

| 范围 | 当前状态 | 验收边界 |
|---|---|---|
| C02-04A | **Accepted / Closed** | 产品明确已确认；保留 L2 四项补证与 79 项历史通过记录，本轮不重复测试。 |
| C02-04B / B0 | **Blocked / B0 Draft，未启动** | 计划：共同输入/返回与内部类型、纯元数据映射、无字节 fixture。可独立验证，不以此认定媒体资格或 B 通过。 |
| C02-04B / B1 | **Blocked / Not Run** | 真实媒体 GET/解码/存储、Promotion 接线及必要安全/恢复/Chrome；追加/CAS 与 Runtime save-asset 保留原范围待确认。 |
| DP-02 媒体资格 | **Blocked** | 已有 fail-closed；目标环境硬隔离、完整 PNG/JPEG 校验、原生内存/并发峰值及 OOM/监控/超时/取消直接证据仍缺。不得用 A、sniff 或 probe 替代。 |
| 媒体 DP-04/05/07 与 AS-01～09 | **部分基础可复用，媒体分支 Not Run** | 缺失/损坏、读取期间撤权、代表性媒体候选换主、媒体 pin/cleanup 竞争和 Promotion 退出专项需直接补证；不要求穷举所有故障组合。 |
| D1 / G03 / E1/C03/D2 | **整包未关闭 / Planned / 未启动** | B0 不改变原门禁，不自动进入后续阶段。 |

B1 开发准入：外部目标环境资格与媒体消费者最小证据通过 + 产品确认门禁/单独开发授权。B1 退出：实际媒体 Promotion/原子性/幂等/来源/权限与 Chrome 专项通过，无 P0/P1，提交产品验收；不把退出测试前置为 B0 条件。本轮文档更新，测试 0 项，未运行 Typecheck/Lint/Build。

以下为历史检查点，其当时 Ready/Blocked 与测试命令结果原样保留。

---

## 2026-11-13｜C02-04A L2 最终补证（当前）

本次用户授权采用定向 L2 补证，取代本轮默认全量/双轮前置要求；历史记录保留。详见 [C02-04A L2 验收记录](c02-04a-l2-acceptance.md) 和 [机器结果](c02-04a-evidence/results.json)。

| 范围 | 当前状态 | 本轮证据与限制 |
|---|---|---|
| C02-04A | **Ready for Acceptance** | Promotion Chrome、COMMIT 前断连、已提交响应丢失、API OS 进程重启后原键重试全部 Pass；Promotion 7 + D1 非媒体 43 + 来源/引用 22 + Chrome 7 = 79/79，0 失败/跳过（含 3 个 Node 父测试）；正式 Closed 等产品负责人确认。 |
| C02-04B | **Blocked** | 媒体安全/硬隔离及独立资格证据、进入授权仍待满足；未启用媒体。 |
| D1 整包 | **Implementation Complete / Acceptance Blocked** | 非媒体定向补证通过，不由 A 推导整包关闭。 |
| G03 | **Planned** | 未启动全局架构审查。 |
| E1 / C03 / D2 | 未启动 | 保持原依赖与授权边界，不从本轮自动进入。 |

下方为此前治理和验收快照；其中较早的 A Blocked/Not Run 描述不覆盖本节最新状态。

# P09｜验收矩阵

## 2026-11-13｜DP-06 最小修复补证（后续）

固定 AssetVersion 输入的 mock 已在 ContextSnapshot，丢失点是 prepareOutputOperation 未将该来源并入 simulation。现已只在首次来源合并处修复，沿用三层传播；原断言保留，新增纯真实、混合顺序、节点隔离与固定版本回归。最新同版双轮、命令和指纹见 [修复报告](dp06-simulation-inheritance-fix.md)。本次证据只更新该 DP-06 缺陷的验证，不授予 A 开发权限，不修改 Approved ADR/GD-02/Graph/SQL 或媒体资格。旧 Operation/已提交来源不自动回填，历史数据不因新测试通过而视为已修复。下方 Blocked 报告是修复前快照，整体阶段门禁仍保持。

## 2026-11-13｜C02-04A 开发前必要补证（最新）

**结论 Blocked，生效门禁未变。** 产品已原则批准恢复策略收敛、A/B、叙事 Text→真实 UTF-8 Material、Simulation 继承及 failed/cancelled Run 有效节点主动另存；具体 TR/接口/阶段依赖例外仍未正式确认。下方此前“范围未批准”指历史检查点，不撤销本次原则方向。

本轮只新增 D1 测试及证据记录器，重跑现有范围；最新 [最终验收报告](c02-04a-development-gate-final-report.md) 第 2 节为 DP-01～08 最新逐项对照，第 3 节为同版双轮真实结果，[机器记录](d1-evidence/a-gate-results.json) 为命令/指纹/日志事实。**DP-06 固定资产 mock=true 输入到 server-tool Text 的 Simulation 继承失败**，不能判 A 来源门禁通过；原 43/43 是值/持久化专项，不代替来源门禁。

DP-01/03/04/05/07 本轮补重启、终态有效候选、权限、引用根、双顺序 pin/cleanup 及恢复证据。通用 TXT 引用夹具不是 Text Promotion；AS-01～09 仍 Not Implemented / Not Run。DP-02 媒体与 B 保持 Blocked，R3 本轮 Not Run，均不冒充 Passed。两轮实际执行不等于两轮通过，失败断言未弱化。GD-02/Approved ADR/R1/SQL 原文未改。

## 2026-11-13｜D1 策略与 C02-04 分范围待审矩阵

**产品失败处理原则已确认；以下技术验收调整及 A/B 门禁例外待批准，不修改当前生效门禁。** D1 仍 Implementation Complete / Acceptance Blocked；C02-04 仍 Blocked；PNG/JPEG fail-closed。A/B 仅为待批准范围标签，不是新增阶段。当前事实以 [非媒体收敛](d1-nonmedia-convergence.md)、[修复候选](d1-fix-verification.md) 和机器记录为准；本轮未运行新增功能测试。

统一分类：**保留**原子提交、已提交 Batch/候选持久与固定身份、未知核对、引用/授权、媒体硬隔离、来源/历史与计费/重试幂等；**调整**所有故障最终恢复成功的要求，只有确定未提交且无法恢复才可失败；**禁止**unknown 直接当失败、丢已提交候选、自动付费重调、关闭安全 gate。用户主动免费重新生成必须是关联原任务的新任务，具体入口/预算/账本待 D2/V1.1，本轮不解禁 Retry。

| DP | 调整前 | 待批分类及调整后 | 已有证据（非本轮执行） | 缺少证据 | 对 C02-04 门禁的影响（建议，未生效） |
| --- | --- | --- | --- | --- | --- |
| DP-01 | 固定输出身份、多类型/端口、重启回读、Legacy 不回写及部署兼容 | **保留**值/身份/历史/reader-writer 兼容；**可延后**真实滚动部署和备份回滚演练到生产前 | 非媒体 43/43 的类型/空值/multiple/容量、稳定 ID；修复候选 Legacy 逐字段不变 | 兼容读写矩阵补齐、同版完整两轮；生产 reader 切换/回滚仍 Not Run | A/B 共用前置；A 不得用文件 Material 回填原 inline slot |
| DP-02 | 非媒体类型/配额；真实 PNG/JPEG PUT/GET/hash/完整解码及隔离/资源矩阵 | **保留**类型、配额和实际媒体硬隔离/边界/OOM/超时/监控关闭；**可延后**全尺寸×并发×故障穷举和长压/全项目容量；A 另验 txt 完整存储 | 非媒体边界；PG 配额/竞争；无隔离 fail-closed；真实对象 PUT/GET；准入队列通过不等于实际解码并发通过 | 媒体隔离/真实完整解码/峰值与故障资格；A 的 txt Material 准备与回读为 AS Planned / Not Run | 未批准时仍阻断整个 C02-04；若批准 A，非媒体部分先验、媒体子项保留 B Blocked，不标 N/A/Passed；B 启用前不得延期安全证明 |
| DP-03 | 同键单赢家、异内容冲突、多槽原子、旧 Worker/对象覆盖拒绝 | **保留**原子/去重/fencing；**可延后**大规模 Worker/长期竞争压力 | PG 第一槽中断整体回滚、并发快照不可见、唯一 batch/receipt；S3 create-only 竞争；非媒体 false/null | 最终同版完整回归；A promotion 语义意图/文件 key 竞争另归 AS-05，不由 output 去重替代 | A/B 共用前置；两 Worker 正确性不后移 |
| DP-04 | intent→PUT→校验→commit→receipt 各点故障均要求既有结果恢复 | **调整**为代表性已知结果同身份恢复 + 所有失败安全收束；确定未提交且不可恢复可失败；暂时错误/预算耗尽仍阻断；**可延后**故障组合穷举 | 15 类非媒体恢复、双 Worker 原 token/计数不增、COMMIT 后回执丢失显式注入；历史 inline OS SIGKILL/PG；媒体 GET 故障注入 | 媒体真实崩溃换主成功恢复；明确不可恢复与暂时阻断的正反例；非媒体最终两轮；没有新增真实断网证明 | A 须有 inline 代表性崩溃/查账/不重调证据；媒体对应项归 B；Promotion 的恢复仍独立 AS-06 |
| DP-05 | 四角色、撤权/停用、IDOR/跨项目/模式、敏感分级、读取期间权限变化 | **保留**全部权限边界；**可延后**生产网络/运维配置验证 | 修复候选四角色/HTTP summary-content/跨项目/撤权竞争；非媒体正文与 staging 隔离 | 媒体 GET 期间撤权；A 主动另存正文后的 asset.read 共享范围与拒绝旁路为待审/AS 项 | 非媒体权限为 A/B 共用前置；媒体读取撤权归 B；A 不能“洗白”敏感输出为全员可读资产 |
| DP-06 | lineage 可信、simulation 继承、无伪 Invocation/usage、交给 Version | **保留**来源与 Fake 标记；**可延后/归后续**Version 继承给 AS、真实 Provider usage/费用给 D2/V1.1 | 实际 local-mock→server-tool DAG simulation 保留、来源伪造拒绝；43/43 未写资产/Invocation | 固定资产输入来源全矩阵；A/B 受信 mock/Version 继承尚未实现，不能计 D1 Passed | 来源矩阵是 A/B 共用缺口；TR-03 批准后各自 AS-04 再验；不提前建计费系统 |
| DP-07 | unknown、取消/发布、候选/引用/cleanup、损坏消费者以及故障全矩阵 | **保留**unknown 不重调、终态/已提交候选、各引用根与 pin/pending 竞争、损坏拒绝；**调整**不强求每次原候选复原；**可延后**自动清理/保留上线和全根×全故障组合，启用前补齐 | 修复候选 pin 双顺序、待恢复根、七天拒绝、cleanup DELETE 前后 OS crash、取消串行；recovery_blocked 不清理 | 所有引用根逐类断言；媒体损坏后完整消费者链；A 新 journal/orphan key 准备根与删除竞争尚无证据 | 非媒体历史/引用安全为 A/B 共用；A 新准备对象必须另验；媒体可用性归 B；不能因 A 先做取消已存在清理保护 |
| DP-08 | GD-02 时序/读口与发布接缝；D1 不创建 Version、不终态回填；整包通过后进入 C02-04 | **保留**类型化成功/领域职责；**调整建议**允许非媒体适用 DP 验收后仅授权 A，B 仍等待媒体；AS/Review 不倒置为 D1 前置 | D1 无 Version 写入/Material 不冒充版本；技术稿同 client 可行性审查 | 本次 TR/契约/分范围门禁批准、适用 DP 与同版两轮；AS 全部尚未执行 | 这是需要产品显式批准的依赖变更，不是当前 Ready；A 通过不代表 D1/C02-04 整包通过 |

两轮要求保留：同一候选代码与批准的适用范围连续两轮，逐命令记录 Passed/Failed/Blocked/Not Run/skip；媒体子项单列 B Blocked，不能带跳过宣称整包通过。旧 511/513 和 43/43 是不同范围/指纹的证据，不能拼成最终两轮。

C02-04 AS-01～09 不新增编号，按 A/B 分列适用断言：A 的 AS-03 是 txt 真实对象回读，AS-04/05/06 分别为 provenance/幂等/原子与故障；B 追加媒体/Runtime save-asset，不能用 A 代替。全部资产化仍 Planned / Not Run。开发进入/实现退出、五项 TR 与测试设计见 [分范围评审](c02-04-scope-gate-review.md)。本节只更新待审意见，不重写下方历史结果或契约断言。

## 2026-11-13｜D1 非媒体补证与 C02-04 设计评审

[非媒体专项](d1-nonmedia-convergence.md) 43/43 通过，零失败/跳过/取消，补充三类型提交/读取/恢复、multiple 与容量边界；不等于 DP-01～08 全部通过或两轮完整验收。媒体继续 fail-closed，D1 保持 **Implementation Complete / Acceptance Blocked**。C02-04 仅形成 [接口与事务待审方案](c02-04-technical-review.md)，AS-01～09 保持 Planned / Not Run，阶段仍 Blocked；E1/D2 未启动。下方早期绿色/Planned 记录仍为历史。

## 2026-11-13｜D1 验收阻断修复候选

当前状态：**Implementation Complete / Acceptance Blocked**。本轮完成安全修复及部分补证，不自行批准 D1。下方较早的 Pending Product Acceptance、绿色回归和 Planned / Not Run 均为历史检查点；本版本以 [修复记录](d1-fix-verification.md)、[当前机器证据](d1-evidence/regression-results.json) 为准。

当前 Worker 在 macOS；没有可验证的原生解码内存硬隔离，媒体保持关闭。Linux cgroup v2 分支已加入能力门禁，但尚未在目标部署完成峰值、OOM、监控故障与超时资格验证。DP-02 / 媒体 DP-04 仍 Blocked，两轮完整回归 Not Run；旧版本的两轮通过归档为 [修复前记录](d1-evidence/regression-before-fixes.json)，不能沿用。

C02-04、E1、D2 未启动；Approved ADR、Graph Contract、SQL019 未修改。没有提交、推送或合并。

## D1 开发进度补充

2026-11-13 最终结果：同一代码指纹的连续两轮、每轮 16 项检查均通过。每轮 D1 4/4、全量 496/496、PG 278/278，C01/G01/C02 与 R1～R4 均通过，Typecheck/Lint/Build/diff 全部退出 0，失败/跳过/取消为 0。DP-01～08 的 D1 适用证据与范围边界逐项列在 [实施记录](d1-implementation.md)；C02-04/Chrome/真实 AI 未执行，不计通过。当前为 Implemented / Pending Product Acceptance，未自行关闭 D1 或解锁 C02-04。

最新实施范围、接口、部署参数、失败轮次与最终连续两轮记录见 [D1 实施记录](d1-implementation.md) 和 [D1 回归证据](d1-evidence/regression-results.json)。下方初次 inline 结果为历史检查点；DP 退出结论不得用初次 2/2 替代媒体/恢复专项。

产品已批准 D1 实施。当前 inline 基础专项 2/2、其 Scheduler PG 子回归 47/47 通过；Typecheck/Lint 已在稳定 operationId 接入后通过，Build 在初始 inline 接入版本通过。尚未执行 DP-01～08 完整专项、媒体存储/Worker 故障注入和两轮完整回归，全部保持未完成。详情见 [D1 实施记录](d1-implementation.md)。

## 2026-11-12｜当前状态：C02-03 已关闭，D1 / GD-02 设计待审

产品本轮明确确认 C02-03 **Approved / Closed**；已只读核对 Notion 最新关闭记录（页面最后编辑时间 2026-11-12T11:35:57.133Z，verification: unverified），与用户指令一致。关闭依据沿用原实施报告/历史测试证据，本轮没有重新执行功能验收；以下较早的“等待产品确认 / In Progress / Ready”记录保留为历史，不再表示当前状态。Notion 仍由 ChatGPT 维护，本轮未写远端。

D1 技术设计已完成定向修订，状态为 **Draft / Pending Product Approval**：[D1 模型、代码审计、API 与 DP-01～08](d1-run-output-persistence-design.md)；[GD-02 时序、状态机、失败恢复及契约差异](gd-02-output-commit-contract-draft.md)。D1 是能力包，不新增正式编号。既有成功 Attempt JSON 已持久化；媒体值/稳定输出身份/提交恢复尚未实现，不能把本轮设计记作功能通过。

当前：C02-04 **Approved / Blocked by D1 + GD-02**；C03 **Approved / Blocked by C02-04 + E1**。顺序保持 C02-03 → D1（含 GD-02 审查）→ C02-04 → E1 → C03 Fake 工程验收 → D2 → 独立真实 AI 生产验收。P09-F 为 Production Readiness & Operational Assurance，退出细则仍待定；Studio/同步/草稿未覆盖项仍在 Backlog。

本轮仅申请 OD-01～06 技术审查：类型化成功/版本门槛、输出与快照扩展、首版媒体/配额、已知暂存恢复的 fencing、Fake 来源兼容、清理保留策略。没有修改 Approved ADR/Graph Contract、业务代码或历史证据。GD-02 尚未批准；D1 未实施，DP 全部 Planned / Not Run，C02-04 不解除阻断。

## 历史记录｜2026-11-12 C02-03 实测结果（当时等待产品验收确认）

EX-01～09 的实际实现/证据映射见 [实施报告](c02-03-canvas-workflow-execution.md)。C02-03 Chrome 23/23；既有 C02-02 Chrome 23/23，G01、C02-00 原浏览器脚本退出 0。连续两轮全回归每轮 **921 次测试执行：921 通过、0 失败、0 跳过、0 取消**；每轮 Typecheck/Lint/Build/diff 检查均通过。[机器结果](c02-03-evidence/regression-results.json) 与失败候选记录独立保留，未更改旧阶段 849 或其他历史计数。

本阶段仅申请 Server Fake 工程执行接入与 Local v2 显式门禁验收。生产 Workflow Executor 未启用；Run/Node Retry 不具备安全 lineage，继续禁用；GD-02、D1 与资产/审核/真实 AI 仍按既定依赖推进。本地保持 **Approved / In Progress，等待产品确认**。本轮不写 Notion、不自行关闭、不进入后续能力。


## 历史记录｜2026-11-12 C02-03 实施与验收记录索引

Canvas 固定 v2 Revision 的预检、同键启动、正式 Run/NodeRun 状态投影、取消、刷新与历史恢复已实施。Local 明确不支持执行；生产 Registry 仍无启用的 Workflow Executor，Fake 仅隔离测试装配。Run Retry / Node Retry 保持安全禁用。实际接口、EX-01～09 证据、Chrome 和连续两轮回归详见 [C02-03 实施与验收报告](c02-03-canvas-workflow-execution.md)。本地状态保持 **Approved / In Progress，等待产品验收确认**，不自动关闭或进入 D1。

## 历史记录｜2026-11-12 Approved 治理及 C02-03 开发授权

已读取 Notion 路线图最新“治理收敛｜新增决策批准”节（last edited：2026-11-12T10:59:16.111Z）。D1 为 C02-04 前置能力包/门禁，不新增正式阶段；C03 负责 Fake 工程业务闭环；P09-F 当前规划名为 **Production Readiness & Operational Assurance**，负责生产就绪及部署/监控/故障恢复/隔离/安全/容量/备份/回滚保障，详细退出标准待定；D2 负责真实 AI Workflow Executor，真实链路另行验收。Studio v2 编辑、实时通知、跨页刷新和草稿冲突协调的未覆盖部分进入 Backlog。

GD-02 为 C02-04 的技术设计门禁，具体 Output Commit→可选 AssetVersion Commit→下游读取时序尚未批准，不阻断 C02-03 Fake JSON。批准依赖仍为 C02-03 → D1（含 GD-02 审查）→ C02-04 → E1 → C03 Fake → D2 → 独立真实 AI 验收，无循环；F 不重复业务验收。原五项 Superseded 和关闭历史保留，不新增 D/E 正式编号。

本轮明确授权 C02-03 实施，状态 **Approved / In Progress**；C02-04/C03 保持既有 Blocked。下文上轮 Draft/待确认/本轮仅规划等记录为历史；已批准的上述职责方向以本节为准，具体技术契约和 F 退出标准仍未批准。不修改 Approved ADR/Graph Contract，不实施后续能力，不自行宣布 Closed。

## 历史记录｜2026-11-12 治理收敛草案（已由顶部批准更新）

已重新读取 Notion 最新正式治理节，现有编号、六项批准决定、状态与依赖继续有效。[治理收敛记录](governance-convergence.md) 登记新增差异、D1 最小门禁、C03/F 边界、真实 AI 验收归属及未覆盖需求。GD-01～05 是治理记录 ID，不是阶段号；新增建议为 Draft / Pending Approval，不能当作 Approved 实施范围。P09-F 现有 Integration 名称保留，Production Readiness & Release Validation 为待批准建议名；C02-03 仍为 Approved / Ready，本轮不开发。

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

EX / AS / E2E 范围已获产品批准；当前状态和依赖见顶部编号说明。实际实施结果另行记录，不改变历史验收证据。

本矩阵定义跨阶段验收，不能整体视为通过。2026-11-12 已完成 B05-R1 HTTP 闭环、B05-R2 多 OS Worker/Fake/PG 并发与崩溃专项，以及 B05-R3 隔离基础设施/迁移恢复专项；各阶段未覆盖内容仍开放，具体范围见下方 R1/R2/R3 增量。

| # | 场景与步骤 | 必须断言 | 证据类型 | 阶段 |
|---|---|---|---|---|
| 1 | 从 Asset Library 将角色立绘拖入 Canvas；刷新并切项目 | CanvasObject 只存 Asset/Version refs；Version 固定；Material bytes 在当前 MaterialStorage；刷新恢复；跨项目拒绝 | Browser E2E + Local Repository/IDB; Server PG API; 同名跨项目 IDOR | C/D |
| 2 | 连接 Asset Image output → AI Image input | Registry port compatibility; direction; accepted edge persists under Definition revision; Canvas reopen restores same edge | Workflow Service unit + PG/IDB contract + browser | B/C |
| 3 | 试连 image→text wrong port / input→input | command rejected before save/run, shows exact incompatible ports, revision unchanged | Service/API negative test + browser | B/C |
| 4 | 建 A→B→A dependency | DAG validator rejects create/update/import, includes cycle; no Execution/TaskRun created | domain contract test + PG API + Local | B |
| 5 | Free→Workflow→Free toggle after moving asset node and adding edges | exact Canvas positions/AssetVersion refs preserved; Workflow edges still only on Definition; normal free placement does not auto-add edge | browser refresh/reopen + repository snapshots | C |
| 6 | Run one ready node / one target with upstream deps / full definition | `nodeId` scope only runs node when all input refs available; dependency selection = ancestor closure + target; full = all nodes; unrelated branch skipped; stable returned run node IDs | server runtime integration + executor spy | B |
| 7 | Run mock Image Node | UI says Mock; outputs `MaterialRef` with mock flag; creates Asset+immutable AssetVersion using existing services; source links to workflow execution/node; result Canvas object refs new version | Local + Server integration test using fake provider/storage | D |
| 8 | Start run then edit/save new definition revision | Run stores immutable old snapshot/revision; old NodeRun ordering/params/inputs unchanged; next run uses new revision | PG concurrency/snapshot tests | B |
| 9 | Same asset name in two Projects | lookup, update, node binding, run and Canvas preview cannot cross project boundary | PG/IDB test + API IDOR test | B/C/D |
| 10 | Refresh app mid-run / retry duplicated command | durable status restored; same idempotency key/hash returns same Run; different payload conflicts; no duplicate AssetVersion | API/service fault injection + browser resume | B/D |
| 11 | Provider request times out after dispatch | Invocation outcome_unknown; no automatic second request; explicit recover/new attempt retains old record | provider test double + Runner event inspection | B/D |
| 12 | Worker crash before/after external output commit | lease/recovery restores safely; output/receipt linked exactly once; known uncertain side-effect is not replayed automatically | PG failure injection/recovery test | B/D |
| 13 | Manual Approval node then approve/request changes/reject | authorized actor only; Review and Workflow/NodeRun/TaskRun transition recoverable/consistent; duplicate decision idempotent | API auth + PG transaction/failure injection + browser | E |
| 14 | Export approved fixed AssetVersion(s) | source snapshot fixed; binary format/checksum/manifest; failed storage recoverable; download auth checked; version history not silently switched | Storage API integration + browser download | E |
| 15 | Network loss, API timeout, permission revoke, storage unavailable | UI preserves draft; request IDs and safe errors; retry follows same command key; revoke blocks next side effect; no misleading success | Browser + fault injection API suite | F |
| 16 | Build representative 100/500 node Graph, drag/zoom/connect at narrow/desktop viewport | frame budget/interaction stays within agreed target; no all-node rerender per status; keyboard/focus; reduced motion | Performance browser profile + accessibility checklist | C/F |

## 当前证据不能替代的部分

F1 Workflow Local tests cover DAG dependency gating, review wait, retry and browser reload for Local Runtime. P08.5 C4 tests cover API authorization/PG reads and writes where listed; D tests cover durable **Agent** Runtime; E tests cover S3-compatible storage/Material association. None implies scenario 6/7/8/13/14 for a unified Server Workflow end-to-end run.

## Definition of Done

每个 row 有可重复命令/fixture、build artifact/version、结果记录和观察日志；失败用例也记录。生产 Provider 用量/成本不拿来做自动 CI。验收报告把 Local Mock、Server fake Provider 和真实付费 Provider 三类分开。

## R1 修订基线

以下 R1 合同取代初稿中的单 Workflow 视图、未确定的绑定、queued 新枚举和“把运行范围放入 Definition”建议：

- [绑定与 Definition v2](graph-contract.md)：多 Workflow/多 Canvas，固定 revision；Data 隐含依赖；v1 只读适配。
- [执行状态与恢复](execution-design.md)：专属 TaskRun、终态重试新 Run、同一 worker/queue 扩展、不可变 executionPlan。
- [API 与角色权限](server-api-gap.md)：保留 Admin 非 Editor 的现有策略；项目作用域、幂等与字段投影。
- [隐私、资产与保留](asset-integration.md)：不可变固定版本、引用保护、敏感信息分级。

P09-B 顺序：批准五份 ADR → 双版本 reader/validator 与 fixtures → executionPlan/queue 追加迁移方案复核 → start/scope/idempotency API → deterministic tool scheduler → checkpoint/fencing/恢复 → 权限/脱敏与 PG 集成验收。P09-C 可在 reader/Binding 合同冻结后并行；真实 Provider、Review/Export 完整闭环按 D/E 阶段。

新增验收：多画布布局独立；多 Definition 同画布；删除/复制/升级 binding 生命周期；v1 原始 hash 不变；未知 Registry 只读保留；Data 环与 Reference 环区别；终态 retry 创建新 IDs；三种 Provider 发送阶段故障；过期 lease 拒绝旧 worker 提交；Owner/Admin/Editor/Viewer 正反权限；跨项目 cursor/版本/收据拒绝；敏感字段不进入响应；引用素材阻止清理。以上是待实施测试，无运行通过声明。

五份 ADR 均于 2026-11-11 Approved。B01 实际完成范围与验证结果见 b01-implementation.md；其它验收项仍待相应阶段实施。保留天数、部署配额数值待产品/运维确认，不自行设定。


## B02 实测覆盖

[B02 实施记录](b02-implementation.md)的 PostgreSQL suite 覆盖了 execution/snapshot/job 原子提交与插入失败回滚、snapshot hash/固定 AssetVersion/UPDATE 拒绝、同 key 并发 replay 与冲突、project scope、敏感信息拒绝、`SKIP LOCKED` 竞争、lease renew/expiry、fencing stale owner、dispatch intent 后 outcome_unknown、防自动重放、waiting approval lease 释放和终态 job。它不覆盖 Execution HTTP API、DAG 调度、node executor、Provider 或 Review 闭环；矩阵 6/7/11/13 等仍需对应阶段测试。

## B03 实测覆盖

[B03 实施记录](b03-implementation.md)包含 43 项 PG/API 专项断言：执行控制创建、Owner/Editor/Admin/Viewer 权限、CSRF、生产能力关闭、幂等及并发去重、列表 cursor/status、详情/NodeRun/log 脱敏、项目隔离、请求/版本校验、排队与运行取消、过期 lease recovery、重试安全拒绝。该测试不表示 Scheduler、DAG 执行或真实 NodeRun 已上线；矩阵 6、7、11、13、14 仍未完成其端到端目标。


## B04 实测覆盖

`npm test` 中 `p09-b04-scheduler.test.mjs` 覆盖 fake 串行 A→B→C、并行 diamond、依赖传值/顺序、reference 排除、输入/输出 schema、版本错配、取消/失败、幂等 NodeRun、事务回滚、双 Worker、lease renewal、fencing、过期恢复与 outcome_unknown。详见 [B04 实施记录](b04-implementation.md)。这些结果仅适用于 Fake Executor。


## B05-R1 实测覆盖（2026-11-12）

[B05-R1 HTTP E2E 报告](b05-r1-http-e2e.md)记录 20 个子场景及父测试，共 21 passed / 0 failed / 0 skipped。独立命令：`npm run test:p09-b05-r1`。

| 本轮验收项 | 状态 | 证据与限制 |
|---|---|---|
| HTTP Session/权限/Revision/Graph/Registry/AssetVersion 创建链路 | Passed | 202 durable response；七类创建记录同一事务；失败回滚 |
| 独立 Worker 自动消费 | Passed | 不同 PID、真实 Lease/Fencing、不可变 Snapshot、NodeRun/Attempt/TaskRun/Job 一致 |
| 单节点、串行、diamond 并行、并发上限、三类边 | Passed | HTTP 发起，Worker 自主调度，PG 时间/输入/输出及 IPC 调用证据 |
| HTTP 查询、失败、排队与运行取消 | Passed | 安全输出查询；取消不派发下游，已完成历史保留 |
| 角色/项目/固定 AssetVersion 隔离与生产 Registry 关闭 | Passed | Admin 不继承 Editor；跨项目拒绝；Fake 仅显式测试注入 |
| R2/R3/R4、真实 Provider/生成 AssetVersion、UI/Review/Export | 未验证 | 本轮不执行，不把关联矩阵行整体标为 Passed |

修正 B04 reference 测试竞态后，两轮 `npm test` 均 410/410、两轮 `test:postgres` 均 226/226，全部 0 failed / 0 skipped；Typecheck/Lint/Build/diff check 通过。

对上表原始场景 4/6/8/9 增加服务端 Fake/HTTP 证据；单节点/全部图已实测，但不能扩展为所有 scope、Local parity、跨端 UI 或真实素材生产全链路均已通过。B05 整体维持未完成。


## B05-R2 实测覆盖（2026-11-12）

独立命令 `npm run test:p09-b05-r2`，23 个子场景 + 父测试共 24 项。详见 [多 Worker 恢复报告](b05-r2-multi-worker-recovery.md)。故障专项不并入普通测试 glob，不与使用相同数据库/端口/进程的测试并行。

| 验收项 | 状态 | 证据/边界 |
|---|---|---|
| 五轮双 Worker Claim 竞争 | Passed | 独立 OS PID/Worker ID/PG backend PID；每个 Job 唯一有效 Owner，只有胜者调用 Fake |
| Lease Renewal / 自然 Expiration | Passed | 真实时钟跨越初始 TTL，续租排除抢占；阻塞 renew 后自然过期，新 Claim fence 1→2 |
| Fencing 拒绝旧写入 | Passed | 过期、接管后、终态后 36 次真实 begin/commit/finalize/finish/release/renew 拒绝；业务快照不变 |
| C1–C8 SIGKILL 矩阵 | Passed | 安全点恢复完成；dispatch 不明则 paused/outcome_unknown，不伪造成功/自动重放 |
| 并行 DAG 接管 | Passed | 已提交 B/C 时只补 D；未决 C 时安全阻断且 D=0；旧成功 Attempt 原样保留 |
| HTTP 取消与恢复竞争 / SIGTERM | Passed | 取消持久化，成功历史保留，不启动新节点，无终态回退 |
| 外部副作用 exactly-once | 未验证/不保证 | Fake 没有真实外部副作用；仅证明调用计数和 unknown 阻断策略 |
| R3/R4、PG 网络/迁移中断、压力容量 | 未验证 | 不在本轮执行范围，B05/P09-B 仍不能关闭 |

原矩阵场景 12 的 **Fake/PG/真实 Worker 进程崩溃部分** 已补证；不将真实 Provider/外部存储提交整体标为通过。场景 11 的真实 Provider 超时仍不能由本轮取代。

R2 最终回归：R1 两轮均 21/21，R2 最终版本两轮均 24/24，单元两轮均 410/410，PostgreSQL 两轮均 226/226；各轮失败/跳过均 0。Typecheck、Lint、Build 与 diff check 通过。R2 无阻断项，具备验收后进入 R3 的技术条件；当前停止，未执行 R3/R4。

## B05-R3 实测覆盖（2026-11-12）

专项入口 `npm run test:p09-b05-r3`；详见 [R3 基础设施恢复报告](b05-r3-infrastructure-recovery.md)。仅下列已执行范围计入覆盖，最终回归数字以报告为准。

| 验收项 | R3 覆盖 |
|---|---|
| PG-01–06 | 真实断连；创建/Claim/续租/结果提交/终结；回滚与 COMMIT 已落库但确认丢失；同幂等键确认原请求 |
| Pool | 专用 PG stop/start；同一 HTTP/Worker 实例恢复；UNAVAILABLE 分类与错误退避 |
| S3-01–04 | Health/S3 readiness 分离、缺失对象、写入失败、专用 RustFS stop/start；资产引用与失败诊断保留 |
| M-01–07 | 新库、带旧数据升级、重复运行、017–020 SQL/连接中断、恢复与双 OS 进程 advisory lock |
| 数据与查询 | Snapshot/Event 不可变、无孤儿 Job、历史成功 Attempt、跨项目约束；unknown 保留原始状态并派生 paused/无有效 Worker Lease |
| 仍未验证 | 真实 Provider 副作用、HA/灾难恢复、压力容量、R4；不整体关闭 B05/P09-B |


R3 最终结论：专项两轮均 29/29，R1 两轮均 21/21、R2 均 24/24、全量单元均 410/410、PostgreSQL 均 226/226；各轮失败/跳过均 0。Typecheck/Lint/Build/diff check 通过，专用资源清理完成。R3 无阻断项，具备验收后进入 R4 的技术前置条件；当前停止等待验收，R4 未执行，B05 整体未关闭。

## 2026-11-12｜B05-R4 最终性能与集成增量

详见 [R4 最终验收报告](b05-r4-final-acceptance.md)。L1–L6 按 1/10/50/100 串行与 50/100 Diamond、1/2/4 Worker 各完成三轮；60 秒受控持续负载两轮均清空队列，最终 R4 专项两轮通过。B01–B05 的已列测试范围均有证据；真实 AI 节点、Provider exactly-once、生产 HA 和正式 SLA 仍未验证。

R4 不启动 P09-C，不把本机性能基线当作生产容量或 SLA。P09-B 具备作为 P09-C 稳定开发底座的技术条件，正式关闭等待验收确认。


## P09-C01-G01｜新增验收项（2026-11-12）

| 验收项 | 证据 |
| --- | --- |
| Owner/Editor 业务详情、Admin/Viewer 摘要；所有角色去凭据 | G01 专项真实 HTTP 四角色矩阵 |
| Definition 列表/详情/历史及 Execution/Task/Run/Invocation 旁路 | G01 哨兵测试、跨项目与 query 绕过测试 |
| 摘要不回写、旧图/历史快照不变 | DTO 写入拒绝、名称修改、Repository 原文/hash 断言 |
| 切换角色不复用 Owner 响应 | Chrome 延迟响应、账号切换、降权、退出测试 |

结果与全量回归统计统一见 [G01 报告](c01-g01-definition-read-projection.md)。G01 是 C01 前置修复，不表示 Canvas Binding 已交付。


## C02-00/01 当前进度（2026-11-12）

Server v2 受控写入及部分 Canvas Chrome 路径已实现；Local v2 与完整两轮回归尚未完成，不满足阶段验收。实际证据与未覆盖范围见 [实施记录](c02-01-definition-v2-write.md)。不得进入 C02-02。


## C02-00/01 完成记录（2026-11-12）

已完成 Binding smoke 与 Definition v2 受控写入；Local/Server、Chrome、全量单元、PostgreSQL、R1～R4 两轮结果及遗留范围见 [C02-01 实施记录](c02-01-definition-v2-write.md)。可进入阶段验收；C02-02 尚未实施。


## G02 验收记录（2026-11-12）

G02 领域服务与 Server API 验收通过：Local/Server 整组原子升级、幂等与回滚、权限和跨项目边界，以及 Chrome 中受控 API 请求均有专项证据。两轮完整回归通过。证据、覆盖细节与结果见 [G02 实施记录](c02-g02-binding-revision-upgrade.md)。

本结论不包括 C02-02 升级 UI；连线入口、交互反馈、键盘及窄屏体验仍是后续验收项。


## P09-C02-02｜可视化连接验收完成（2026-11-12）

| 验收项 | 结果与证据 |
| --- | --- |
| Reference / Dependency / Data 创建、修改、删除，ID 稳定 | Local 11 项专项、真实 PostgreSQL HTTP 专项、Chrome 实际拖拽及路径选择 |
| Registry / Port / DAG、重复与非法连接 | 复用正式校验；Chrome 键盘循环拒绝，领域用例覆盖类型/端口/基数/缺失节点 |
| Definition revision → G02 Preview/Commit | 使用实际保存 revision，整组升级；其他 Canvas 固定原版；Local/Server 失败恢复及幂等 |
| 移动、缩放、平移、Undo/Redo、键盘、窄屏 | Chrome 23/23，含 Local 原画布和 Ashfall 文本操作 |
| 权限、G01、作用域、迟到响应 | HTTP 四角色矩阵、G01/C02-00 Chrome 回归，scope/活跃代次门禁 |
| 完整回归 | 连续两轮：单元 462、PG 260、C01 5、G01 18、C02-01/G02 18、C02-02 11、R1 21、R2 24、R3 29、R4 1；均 0 失败/跳过；Typecheck/Lint/Build/diff check 通过 |

详见 [C02-02 验收报告](c02-02-canvas-visual-connections.md) 及其机器可读证据。C02-03/04 与 C03 未启动；上述完成状态不扩大 Server 原有素材/Agent UI 范围。

## P09-C 后续阶段验收提案（2026-11-12）

状态与范围以顶部治理表和三份计划为准；六项方向决定已批准。C02-03 实施证据已登记于顶部实测结果及实施报告；C02-04/C03 仍为依赖阻断，不能把 EX 通过扩展为 AS/E2E 通过。下表保留获批要求。

| 阶段 | 状态 | 专项矩阵 | 与原跨阶段行的关系 | 申请验收边界 |
| --- | --- | --- | --- | --- |
| [C02-03](c02-03-canvas-workflow-execution-plan.md) | Approved / In Progress，等待产品验收 | EX-01～09 | 补充 5/6/8/9/10/15/16 的 Canvas 命令、状态、恢复与交互；B 的调度正确性继续复用 | Server Fake 实际运行入口、状态/历史/取消与门禁；Local v2 差异按 PC-02 批准，不声称真实 AI |
| [C02-04](c02-04-workflow-results-asset-integration-plan.md) | Approved / Blocked by D1 | AS-01～09 | 补充 1/7/9/10/12/15 的结果持久化、版本、来源、引用与恢复；不提前关闭 13/14 | 正式资产化与交接，需 D 输出合同；完整 Review/Export 仍依赖 E |
| [C03](c03-end-to-end-production-validation-plan.md) | Approved / Blocked by C02-04 + E1 | E2E-01～12 | 串联 1～15 中相关路径；16 的大图性能仍按 C/F 专项，不拿 Runtime R4 替代 | ENG 必须含 E 的审核/真实文件下载；AI 另需 D 与明确调用授权；部分链路不能冒充完整闭环 |

各计划中的逐项断言和 Chrome 要求是本表的组成部分。大图性能预算尚未批准，不能用“交互正常”替代 agreed target；该开放项不随新阶段自动关闭。

### 能力门禁与不可替代证据

| 检查点 | 当前基线 / 后续必须证明 |
| --- | --- |
| v2 Runtime | Server 已接受 v2，R1 HTTP 测试使用 v2 Fake；Local start 拒绝 v2。不能宣布两者都已支持或两者都需重新做 Adapter |
| 创作与运行 | C02-02 草稿可缺必填输入；运行必须严格校验，不能放宽来通过 UI 演示 |
| Fake / AI | Fake 专用测试装配与真实 PG/Worker 可证明工程链路；不能证明模型、Invocation usage 或媒体产出 |
| 成功输出 | Attempt JSON 成功不等于素材入库；必须回读真实字节、checksum、AssetVersion 与来源；Mock 标签不丢失 |
| 审核 | Local 原审核服务有运行状态/目标快照前提；Server 501 不算成功；不得把成功 Run 回退或修改旧 snapshot 来凑流程 |
| 导出 | Export 记录/sourceSnapshot 不等于生成文件；完整闭环必须授权下载并校验实际文件 |
| 恢复与重试 | 相同命令的网络恢复与终态 Run retry 分开；当前 retry 503，unknown 禁止重放，未来 retry 必须新 IDs |

### 历史规则：后续阶段回归门槛

每个阶段实际实施完成后连续执行两轮，顺序运行共享 PG/故障专项；Chrome 单独执行，避免与基础设施故障注入互相干扰。缺环境或依赖记录 Blocked，不虚报 0 失败即通过。

| 检查 | 现有命令 / 要求 |
| --- | --- |
| 全量单元 | `npm test` |
| PostgreSQL | `npm run test:postgres`；必须提供隔离测试环境并确认 PG 用例实际执行 |
| C01 / G01 | `npm run test:p09-c01`、`npm run test:p09-c01-g01` |
| C02-01 / G02 / C02-02 | `npm run test:p09-c02-01`、`npm run test:p09-c02-02`；G02 包含在前者 |
| R1～R4 | `npm run test:p09-b05-r1`、`npm run test:p09-b05-r2`、`npm run test:p09-b05-r3`、`npm run test:p09-b05-r4` |
| 本阶段新增专项 | 实施时建立 EX / AS / E2E 的可重复入口并写入对应报告；本轮不虚构已存在的 npm 命令 |
| 工程检查 | `npm run typecheck`、`npm run lint`、`npm run build`、`git diff --check` |
| Chrome | 本阶段 UI 专项，加既有 G01、C02-00、C02-02 浏览器基线；真实交互/截图/请求与存储证据 |

逐轮逐命令记录 tests/pass/fail/skipped/cancelled、退出码、日志路径、代码/fixture 摘要、环境和时间。命令重叠的测试执行数不等于唯一用例数；849 仅属于 C02-02 历史基线。超时保留步骤与日志，从未完成步骤续跑；如之后修复代码影响结果，最终版本须有连续两轮完整通过证据，不能拼接不同版本的成功记录。真实 Provider 验证独立授权、独立报告，不放入自动全量回归。

### 本轮规划文档检查

本轮只校验三份计划的必要章节、链接、阶段状态、依赖和决策 ID、一致性、改动范围及 `git diff --check`。不执行新增功能验收、Chrome 或两轮业务回归；已验收历史结果不能复制为本轮执行结果。审批项统一见 [PC-01～PC-06](risks-and-decisions.md)。

## 编号治理验收口径（2026-11-12）

以下为本轮实施前的历史编号治理验收说明，当前 C02-03 结果见顶部报告。Closed 仅表示已批准历史阶段关闭，不重写其用例数/结果。C02-03 的 EX、C02-04 的 AS、C03 的 E2E 是后续实施要求，本轮没有新业务测试通过声明。C03 Fake 工程链路必须等 C02-04 与 E1；D2 后真实 AI 另行验收。D1 负责输出落盘/回读与恢复，AS 矩阵负责首次 AssetVersion/来源/Canvas 关联；不将 D1 输出持久化当成资产版本完成。旧五项编号 Superseded 及逐项需求去向见 [治理主表](implementation-plan.md)。

F 与 C03 重叠的端到端、隔离/恢复证据可在同版本/环境下引用；原 F 的性能、运行保障与发布门槛不随 C03 自动关闭，最终分工待确认。未覆盖 Studio v2 编辑/实时同步继续 Open / 待规划。文档同步不触发 Chrome、业务回归或开发验收申请。

## 治理门禁与验收归属补充（Draft，2026-11-12）

| 对象 | 证据责任 / 本轮新增建议 | 当前状态 |
| --- | --- | --- |
| D1 | [DP-01～08](governance-convergence.md#d1-最小验收矩阵草案不是新增阶段)：持久化/字节校验/来源/幂等/并发/fencing/恢复/权限及交接时序 | 新增门禁草案；Planned / Not Run；不算已完成测试 |
| C02-04 | AS-01～09 负责首次 AssetVersion/Provenance/Canvas 交接；复用 D1 存储证据，补实际版本创建与恢复断言 | Approved / Blocked by D1；GD-02 未解决不能解锁相关媒体实现 |
| C03 | E2E-01～10/12 为 Fake 业务闭环；E2E-11 为 D2 后真实 AI 独立验收所复用的业务证据 | Approved / Blocked by C02-04 + E1；Fake 关闭措辞待 GD-03 确认 |
| P09-F | 建议验证部署/资源/长稳/并发异常/数据完整性/发布范围/回归/已知风险与发布门禁；重叠证据限相同版本与适用环境复用 | 保留现有范围；新名称及退出细则待批准，未设数值阈值 |
| D2 / 真实 AI 生产验收 | D2 证明真实 Executor 安全与输出；独立业务验收还需素材→版本→审核→Approved 导出；模型/预算/凭据授权单列 | 后置依赖；本轮未执行，不以 Fake 结果替代 |
| Studio / 实时同步 / 草稿协调 | ST-V2-EDIT / ST-REFRESH / ST-LIVE / ST-DRAFT 逐项记录已有覆盖与缺口 | Open / Partial / 待规划；非阶段号，不默认成为 C02-03/F 新开发任务 |

上述治理建议没有更改 EX/AS/E2E 原有矩阵、历史通过数量或阶段状态。完整检查项、合同阻断及需要批准的责任归属见 [治理收敛记录](governance-convergence.md)。

## D1 新增验收方案进度（未执行）

DP-01～08 沿用 [治理门禁](governance-convergence.md)，具体断言与环境映射由 [D1 验收清单](d1-run-output-persistence-design.md) 展开；[GD-02 失败矩阵](gd-02-output-commit-contract-draft.md) 覆盖文件/PG 部分成功、响应丢失、多端口原子性、恢复 owner fencing、取消、撤权、对象丢失、清理/pin 竞态。全部 **Planned / Not Run**，设计通过与实现通过分别登记，不改既有 921/849 等历史结果。Version/promotion 的失败项是 C02-04 后续 AS 验收，不在 D1 偷建版本。

本轮新增的验收硬断言：DP-01 必须验证 operationId/batchId/outputId 唯一关系、动态 manifest 冻结和 legacy Reader；DP-02 必须真实完整解码 PNG/JPEG，并覆盖 50 MiB、16,384 px、40 MP、256/512 MiB 预算、10 秒超时及配置缺失 gate；DP-03/04 必须以两个 OS Worker 证明 recovery CAS 单赢家、原 Attempt token 与当前 Job lease 联合校验、commit 响应丢失查收据；DP-07 必须分别验证外部 unknown、已知结果 recovery_blocked、取消先/发布先、deletion_pending/pin 竞争；DP-06/08 必须验证 `simulation → mock → workflow source` 不丢失，且 D1 没有 AssetVersion 写入。

C02-04 的 AS-02/04/05/06 还须证明：同一 tx-bound `PoolClient` 中完成 AssetVersion、Material 关联、workflow provenance、promotion receipt、固定 Version slot、Attempt/NodeRun Success；若采用 Promotion Operation 备选，则逐一注入 version commit 后崩溃、output publish 响应丢失、取消和双请求，证明只产生一个 Version。当前代码只满足前四项中的部分基础，不能将现有 asset.create/append API 测试记作 GD-02 通过。

D1 门禁证据还须包括两轮既有完整回归；本轮仅文档检查，未运行单元/PG/Chrome/Typecheck/Lint/Build。C02-04 的 AS 与 C03 的 E2E 仍未执行，不因 C02-03 关闭或本轮设计而通过。

### D4-R2 核心验收

| 项目 | 结果 |
| --- | --- |
| 登录默认项目、首页选项目发送、打开 Canvas 右栏 | Chrome 通过 |
| 持久化、刷新恢复、历史分组与回跳、续发 | Chrome + PostgreSQL 通过 |
| 直接执行、真实 TokenBox、Token 展示 | Chrome 实调通过 |
| Session / Viewer、跨项目隔离、重放、取消及恢复 | PostgreSQL HTTP / Worker 回归通过 |
| Provider 无用量、澄清续跑、调用未决恢复 | 可控 SSE + PostgreSQL 通过 |
| P09 既有能力与门禁 | 全量串行 618 通过、2 媒体门禁跳过，生产图片 Promotion 保持 Blocked |
| 产品验收 | 待产品验收 |

详细覆盖和测试环境见 [D4-R2 交付记录](d4-r2-director.md)。
