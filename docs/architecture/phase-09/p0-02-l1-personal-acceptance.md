# P0-02｜L1 Personal 可靠性验收

2026-11-14 产品决定。适用于 1–5 人的个人开发和小范围内部测试。P0-02A **Passed**，已完成当前阶段必验范围。P0-02B **Deferred**，生产图片 Promotion 发布 **Blocked**。历史故障和演练证据按原范围使用。

## 新旧标准

| 项目 | 原生产验收 | L1 Personal |
| --- | --- | --- |
| 环境 | 专用隔离 Linux 环境，正式组件同机，冻结装配及资源基线 | 允许共享 Vultr，API 与 decoder 进程隔离，使用独立测试项目、数据库与对象桶；资源不足时暂停高风险媒体任务 |
| API 健康 | 内核 OOM 至清理窗口内须有连续实测 | 检查 Worker 异常退出前后 API PID、重启数和基本 HTTP 可达性 |
| 任务日志 | 请求、Worker、systemd Invocation ID、内核和清理全链路 | 基础错误码及具体 Worker taskId，足以定位失败；可按同一条结构化日志关联 HTTP 请求 |
| 恢复 | 正式 Promotion OOM、清理后端到端恢复及全过程观测 | 普通 Worker 故障证据与事务回归，服务重启可回读，支持人工安全重试或提交新任务 |
| 数据与扣费 | 固定版本、事务、可追溯幂等 | 保留同等数据和幂等约束；已知未派发可人工继续，派发结果未知时先核对原 Invocation，避免再次派发 |

沿用正式授权、来源和字节校验、失败关闭、事务原子性、任务状态、AssetVersion 不可变与 Receipt 唯一性。保留 decoder 256 MiB / 32 PID、父组 512 MiB / 96 PID、零 Swap、执行 30 秒及清理最多 2 秒的既有边界。保留异常退出、超时和隔离锁处置。禁止无上限自动重试。共享主机的真实故障注入仍适用原方案的宿主机保护条件和单独授权。

## P0-02A 现有证据复核

**Passed** 表示现有证据覆盖该条所述能力。**Partial** 表示证据覆盖部分断言或场景。**Not Verified** 表示缺适用证据。**Deferred** 表示后续阶段再验收。**Blocked** 表示发布或使用范围当前不能通过相应门禁。

| # | 断言 | 状态 | 现有证据及范围 |
| --- | --- | --- | --- |
| 1 | 复用 Worker Crash 通过证据 | **Passed** | 正式 Promotion 遇 Worker 崩溃返回 503；历史崩溃结果可复用。 |
| 2 | Worker 异常退出时 API 主进程存活 | **Passed** | 644 次 HTTP 200，3 次位于崩溃至清理窗口，API PID 未变，重启数为 0。 |
| 3 | 失败任务无成功 Receipt | **Passed** | 实机崩溃的失败 Output 对应 Receipt 查询零行；本地协议故障专项也断言收据数不变。 |
| 4 | 失败任务无错误 AssetVersion | **Passed** | 实机崩溃关联版本数为零；专项在版本写入失败时验证回滚。 |
| 5 | 已有 Material、Output、AssetVersion 无覆盖 | **Passed** | 本地 Linux、真实 PostgreSQL/RustFS。对四种 Worker 故障逐次比较对象 SHA-256、Material/Output/固定 AssetVersion 行与引用指纹，并验证重启后可读。 |
| 6 | 服务重启后可回读既有数据 | **Passed** | 真实 PG/RustFS 与测试协议端的 API 进程重启专项证实原版本回执、Output projection 和对象仍可读。 |
| 7 | 故障后支持人工重试或新任务 | **Passed** | 现有专项用测试协议端验证 timeout、quarantine、unavailable 失败后，由测试方重新提交并成功；版本写入异常回滚后也可重试。实机崩溃后的人工重试未单独记录。 |
| 8 | 重试无重复提交或扣费 | **Passed（应用侧）** | Promotion 人工重试只产生一条收据和一个新版本，重启重放不新增写入或 Worker 调用。D3 Stub 的未知结果经重启并发重放，原 Definition、Run、TaskRun、Invocation 不变，无模型 Output 或新增派发。供应商账单对照 **Not Verified**。 |
| 9 | 日志可定位具体 taskId | **Passed** | 四种错误的 HTTP requestId 均关联派发和失败日志，taskId 与 Unix socket 测试端实收一致，状态、错误类型和时间戳经断言。 |

任务状态专项通过。测试使用既有 Scheduler 提交并结束原生成 Run，随后让 Promotion 遇到 Worker 超时、隔离锁、不可用和连接断开。每次请求均返回 503。原 Execution、NodeRun、Attempt 与 TaskRun 保持成功，未产生任何部分资产写入。恢复后重新提交同一 Output 得到 201，API 重启后认证 GET 读取原固定版本，重放返回已提交版本。

[历史实机 Worker Crash HTTP 与 PG](d1-evidence/c02-04b-runtime/final-text-p0/p0-crash-postgres.jsonl) · [历史健康样本](d1-evidence/c02-04b-runtime/final-text-p0/p0-crash.jsonl) · [本轮测试记录](d1-evidence/p0-02-readiness/l1-personal-regression-2026-11-14.log)。

## 本轮复验

| 环境及操作 | 实际结果 |
| --- | --- |
| 本地 Linux 容器，私有 cgroup v2。真实 PostgreSQL 54330、RustFS 9000，临时数据库和桶，测试专用 Unix socket 协议端。运行 `scripts/p09-c02-04b-promotion-e2e.mjs`。 | 8 通过。覆盖故障指纹与日志、版本不可变、撤权、版本写入失败回滚、并发去重和重启回读。初始容器的解码 RSS 检查曾返回 executor_unavailable，补齐 procps 后最终实测通过。 |
| 本机 Node 24、隔离 PostgreSQL，运行 C02-04A、D2、D3 专项。 | 17 通过。D3 未知结果同键重放维持原 Run 暂停、单条原 Invocation 和零新增模型调用。 |
| 本机 Node 24，Provider 单元测试与 D1 非媒体 PostgreSQL/HTTP 回归。 | 48 通过。类型检查、Lint、生产构建均通过。 |

实机 Worker Crash 原始记录继续适用，本轮新增 Worker 断连回归。真实 OOM、Vultr 配置或服务操作和真实付费故障调用均未执行。

## 人工对账与恢复

1. 从原项目和 Execution ID 查 TaskRun 及 `agent_invocations`，记录 Invocation/operation ID、attempt、时间范围、状态、模型、Provider request ID 和已有用量。保留原提交键；读回或同键重放用于定位原 Run。对 `outcome_unknown` 保留派发预留，避免新键或新 Run 上的同意图重发。
2. 在 FORGE AI 侧核对 Invocation 唯一性、项目派发预留和已记录用量。现阶段的内部记录是次数和用量台账。若平台另有金额账本，用 Invocation/operation ID 核对是否为同一调用重复入账；当前不假定存在金额账本或已扣款。
3. 用 Provider request ID 对照 TokenBox 请求明细和相应账期的使用或收费记录，再与供应商账单匹配。如果没有上游 ID，按账号、模型和 UTC 时间范围寻找候选，并让供应商确认。时间近似匹配只能作为线索。
4. 一个上游请求被平台重复入账属于内部重复计费；内部仅一次派发而供应商产生重复费用，需要凭上游明细向供应商核对。无法确认时保持待对账，保留原记录。只有确认未计费且允许新尝试时，才由人工决定新提交。供应商实际账单对照 **Not Verified**。

## P0-02B 与可靠性升级

现阶段 **Deferred**：正式 Promotion OOM 注入、毫秒级故障窗口可用性、高频 HTTP 探针、完整 Invocation ID 关联、自动恢复端到端证明、独立隔离主机验收。历史 decoder OOM 隔离 **Partial**，OOM 端到端恢复 **Not Verified**。原始方案和历史证据见 [OOM 方案](p0-02-decoder-oom-acceptance-plan.md)。

- **Private Beta 准备**：确认 P0-02A 完成，按预计负载重审资源余量、隔离布局和停止流程。找出可验证短故障窗口的采样方案，先做真实 API 无故障基线，补跨进程关联与独立环境预演。依据实际 Beta 是否开放 PNG/JPEG Promotion 决定 P0-02B 的执行时点。若依赖媒体故障期间的可用性或自动恢复，先完成对应专项。
- **Production 图片 Promotion 启用前**：关闭 P0-02A 和 P0-02B，按原方案及独立授权验证正式请求的受控 OOM、cgroup 隔离、实际故障窗口内主 API 可达、事务完整性、清理与恢复成功、重复任务和计费对账。完成目标环境验收和其他适用发布门禁后，单独取得发布批准。
