# Phase 09 验收状态与证据时间线｜2026-11-13

> Image Promotion 当前状态见 [Phase 09 状态](README.md#2026-11-17image-promotion-当前状态)。以下为历史快照。

> **2026-11-14 更新：** 当前 P0-02A **Passed**，P0-02B **Deferred**，生产图片 Promotion **Blocked**。D3 已通过正常 Server 真实 Provider 验收。下表与时间线为 2026-11-13 快照。 [现行逐项矩阵](p0-02-l1-personal-acceptance.md) · [D3](d3-normal-server-integration.md)

2026-11-13 产品负责人批准将开发验收与生产发布门禁分开，结论复用已有证据，本轮未重测。下方证据时间线保留各轮原始结果。所有时间为 2026-11-13 上海时间（UTC+08:00）；原始日志保留各自的 UTC 或单调时钟。以测试事件和接线版本特征排序，不使用文件修改时间。

| 阶段或验收项 | 最新状态 | 依据 |
| --- | --- | --- |
| Media Worker S01–S08 | **Accepted** | [资格申请及产品附记](d1-evidence/c02-04b-runtime/final-gaps.md)；仅覆盖独立 Worker |
| B1 | **Approved for Development** | [B1 最终准入](c02-04b-b1-final-gate-2026-11-13.md)；当时将 P0-02 移至集成验收，现已转入生产安全门禁 |
| C02-04A | **Closed** | [已记录的阶段关闭](acceptance-matrix.md) |
| C02-04B Development Acceptance | **Accepted / Closed** | 产品批准按[开发验收矩阵](acceptance-matrix.md)复用真实业务与既有 Worker 资格证据 |
| C02-04B Production Release Gate | **Blocked** | P0-02 生产安全门禁未关闭；未获生产发布批准 |
| PNG/JPEG Promotion 接线及真实 Mac＋Vultr API | **Implemented / Pass** | [真实集成记录](d1-evidence/c02-04b-runtime/b1-mac-vultr-acceptance.md) |
| Chrome PNG/JPEG、Text | **Pass** | [图片](d1-evidence/c02-04b-runtime/final-integration-2026-11-13/README.md)、[Text](d1-evidence/c02-04b-runtime/final-text-p0/README.md)；限已验收的集成配置 |
| P0-01 | **Pass** | [Vultr 监控补证](d1-evidence/c02-04b-runtime/b1-monitor-final.json) |
| P0-02 Worker 崩溃 | **Pass** | [探测](d1-evidence/c02-04b-runtime/final-text-p0/p0-crash.jsonl)、[HTTP 与 PostgreSQL](d1-evidence/c02-04b-runtime/final-text-p0/p0-crash-postgres.jsonl) |
| P0-02 decoder OOM Isolation | **Partially Verified** | [内核与清理记录](d1-evidence/c02-04b-runtime/p0-02-oom-supplement/README.md)确认 decoder memcg OOM 和清理；未覆盖完整故障窗口 |
| P0-02 decoder OOM End-to-End Recovery | **Not Verified** | 缺 OOM 窗口的 API 健康、清理后成功请求，以及可关联失败请求的数据库证据 |
| P0-02 Production Safety Gate | **Open** | 延至生产发布准备且具备获批安全条件时；不阻断开发 |
| D1 Development Acceptance | **Accepted / Closed** | [最终范围和复用证据](d1-final-development-review.md) |
| C03 Development Acceptance | **Accepted / Closed** | 同 Run Chrome 5/5，[C03 最终验收](c03-final-development-review.md) |
| E1-A | **Accepted / Closed** | [产品关闭记录](acceptance-matrix.md)；E1-B / Review 仍 Deferred |
| G03 | **Accepted / Closed** | 产品已确认非生产架构审查。修复与阶段关闭分别跟踪。见 [G03 审查报告](g03-architecture-review.md) |

G03-01～03 开发修复 **Accepted / Closed**。线上旧 AI 路由部署核查独立 **Open / Not Verified**。D1 开发已关闭，C03 Text 子链路结果见 [D1 最终开发复核](d1-final-development-review.md)。

D2 首个 Text Executor **Real Provider / API Delivery Pass，Chrome 同 Run 补验 5/5**。见 [范围与实施准备](d2-first-text-executor-plan.md)。

## Worker 与 C02-04B 证据时间线

| 实际时点 | 证据与版本对应 |
| --- | --- |
| 接线前：独立 Worker 资格 | [初轮资格记录](d1-evidence/c02-04b-runtime/qualification-report.md)及 [原始 JSON](d1-evidence/c02-04b-runtime/qualification.json)保留 11 Pass / 1 Fail。随后 [收口复验](d1-evidence/c02-04b-runtime/closeout-runtime.json)、[媒体边界](d1-evidence/c02-04b-runtime/boundary-final.json)和[准入](d1-evidence/c02-04b-runtime/admission-final.json)的接单单调时钟依次约为 1494453、1494861、1494937 秒。之后 P0-01 补证有 UTC 锚点，实际开始于 **14:07:54.533**。该补证记录 Worker `runtime.py` SHA-256 前缀 `1348ee0b4866`、`decoder.mjs` `4e67a9df2771`；初轮分别是 `e9f407309014`、`24bce65099a0`。Worker Accepted 取自产品附记，初轮结论仍保留。 |
| B1 开发准入后、首轮实机前：Promotion 接线 | [实施记录](c02-04b-promotion-implementation.md)记录工作台、正式 POST、`forge-media-promotion-v1`、Unix socket ingress 和事务收据。 [业务 TAP](d1-evidence/c02-04b-runtime/b1-promotion-business.log)使用真实 HTTP/PG/RustFS 和测试协议端，日志只有用例耗时，未记录绝对起跑时间。先后由接线依赖与随后运行的正式 ingress 确定。 |
| **15:07:53 / 15:08:19**：Mac＋Vultr 真实业务 | [API / Worker journal](d1-evidence/c02-04b-runtime/b1-mac-vultr-journal.log)按请求 ID 与[业务及数据库日志](d1-evidence/c02-04b-runtime/b1-mac-vultr-business.log)对应。正式 ingress 经 broker 验证，PNG/JPEG 分别 201，约 16.2 / 19.8 秒；重复请求返回原版本。该轮 Chrome 未通过，15:29 左右的[复验](d1-evidence/c02-04b-runtime/final-retest/chrome-results.json)也被列表 GET 超时阻断。 |
| **15:38–15:41**：Chrome 图片；**15:52–15:58**：Chrome Text | 图片轮在显式 Vite 集成配置下延长 Workflow 列表 GET 等待，PNG/JPEG 分别 38.830 / 23.018 秒收到 201，查看版本、刷新恢复和防重通过，见[请求计时](d1-evidence/c02-04b-runtime/final-integration-2026-11-13/request-timings.tsv)及[浏览器断言](d1-evidence/c02-04b-runtime/final-integration-2026-11-13/browser-results.json)。Text 在图片轮两次浏览器超时；后续版本在集成配置下启用 Text 请求级等待，Chrome 15.665 秒收到 201；再补非生产、显式请求的 Text Receipt 读取后，查看版本与刷新通过。见 [CDP 原始事件](d1-evidence/c02-04b-runtime/final-text-p0/text-submit-network.json)、[确认结果](d1-evidence/c02-04b-runtime/final-text-p0/text-confirm-results.json)和 [PG](d1-evidence/c02-04b-runtime/final-text-p0/text-postgres.jsonl)。跨机列表延迟仍是优化项。 |
| **15:58:51.154–51.286**：P0-02 Worker 崩溃 | 从故障标记到测试脚本确认清理约 132 ms。[逐次探测](d1-evidence/c02-04b-runtime/final-text-p0/p0-crash.jsonl)共 644 次 HTTP 200，其中 3 次在窗口内；API PID 不变，重启数为 0。真实 Promotion 返回 503，[数据库](d1-evidence/c02-04b-runtime/final-text-p0/p0-crash-postgres.jsonl)无成功 Receipt / AssetVersion。 |
| **15:59:05.155762**：P0-02 decoder OOM；**16:04:10**：只读预检 | [内核时间戳](d1-evidence/c02-04b-runtime/p0-02-oom-supplement/prior-oom-kernel-timestamps.log)确认 decoder memcg OOM；15:59:05.196 broker 确认清理。保护条件触发后，最后一次 HTTP 200 于 15:59:04.909 完成，早于 OOM 约 247 ms；25 次 200 全在 OOM 前。API PID 与重启数未变，但资格 socket 的夹具没有业务 Promotion 身份。补证只读，无再次注入，见[预检](d1-evidence/c02-04b-runtime/p0-02-oom-supplement/read-only-preflight.log)。 |

版本核对边界：本地 Git HEAD `f58e61f` 是 P08.5 基线，不能作为这些未提交集成候选的构建 ID。当前本地 Worker `runtime.py` 指纹前缀为 `f7d20c737a3b`，与接线前补证不同；`decoder.mjs` 仍为 `4e67a9df2771`。后续实机日志可按协议、服务角色、请求 ID 与上述配置行为辨别轮次；未找到可把每轮 API、Worker、前端 bundle 完整绑定到同一源码指纹的清单。当前工作区哈希不追认历史部署哈希。

## 历史报告与当前状态

[安全资格收口原报告](d1-evidence/c02-04b-runtime/closeout.md)中的“当前无正式 PNG/JPEG Promotion 接线”属于**独立 Worker 安全资格阶段、B1 开发及正式接线之前**。[资格申请及产品附记](d1-evidence/c02-04b-runtime/final-gaps.md)记录后续 Worker Accepted 和 P0-02 转入集成验收的决定。两份报告及原证据原样保留。后续已接通工作台、正式 API 和 Worker，真实 PNG/JPEG、图片和 Text Chrome 以及带任务 Worker 崩溃证据有效。当时 Worker 资格通过本身未关闭 C02-04B 或 D1。此次 C02-04B 关闭使用了后续集成证据，D1 仍未关闭。

## 延期的生产安全验证：P0-02 decoder OOM

1. 从实际内核 OOM 到清理和恢复结束的连续真实 API 健康探测。
2. Worker 清理后正常请求成功的实测记录。
3. 与本次 OOM 关联的真实失败 Promotion，以及数据库中无成功 Receipt / AssetVersion 的证明。资格 socket 和崩溃场景的证据不能填补此项。
4. 在宿主机保护条件内完成上述全链路，记录资源压力、隔离计数和既有服务状态。空载只读预检不能证明同一共享主机在故障期间仍满足保护条件。

只有准备生产发布、具备安全测试条件并获得正式执行授权时，才恢复完整验证。沿用 [现有 P0-02 方案与宿主机停止条件](p0-02-decoder-oom-acceptance-plan.md)。无故障演练与只读补证继续有效；它们没有补齐上述证据，也不触发重测。保留 Worker 资格、PNG/JPEG、Text、Worker 崩溃的通过证据及此前失败、超时和安全中止记录。
