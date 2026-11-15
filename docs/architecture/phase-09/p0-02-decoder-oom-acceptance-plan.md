# P0-02 decoder OOM 最终验收方案修订｜2026-11-13

> **2026-11-14 现行状态：P0-02B Deferred。** 本页完整保留原生产验收方案和历史状态。L1 Personal 先执行 [P0-02A 基础故障安全](p0-02-l1-personal-acceptance.md)。恢复本页方案时复核目标环境、短窗口采样、关联与停止条件，取得执行授权后方可注入。历史 OOM 隔离 **Partial**，端到端恢复 **Not Verified**。

> **仅供后续生产安全验收（2026-11-13）：** P0-02 Production Safety Gate **Open**，Worker Crash **Pass**，decoder OOM Isolation **Partially Verified**，End-to-End Recovery **Not Verified**。本方案延期至准备生产发布、具备安全测试条件且获得执行授权时使用。C02-04B 开发已关闭，生产发布仍阻断；末尾旧阶段状态为历史。下列安全停止逻辑及阈值保留，调整须根据实际资源数据另行评估和批准。见 [Phase 09 状态总表](acceptance-status-2026-11-13.md)。

**待正式执行授权，当前不具备正式执行条件。** 适用范围是 C02-04B 的 decoder OOM。上轮确认 decoder memcg OOM，但 25 次 HTTP 200 均早于内核 OOM，且故障夹具通过独立资格入口执行。历史记录见 [OOM 补充验收](d1-evidence/c02-04b-runtime/p0-02-oom-supplement/README.md)。

## 1. 正式执行前的准入

使用同一 Linux 主机上的真实 API、正式 Promotion ingress、broker 和 decoder，保留原身份、沙箱和 cgroup。使用隔离测试项目、数据库和对象桶，故障与恢复各准备一个独立的新 Run、Output 和 Material。装配完毕后固定 API、前端（如使用）、Worker、unit 与验收脚本指纹。停止该测试项目其他写入，确保数据库基线可比较。

| 类别 | 条件与证据 |
| --- | --- |
| A. 冻结安全限制 | decoder `memory.max=268435456`、`pids.max=32`、swap 0、`memory.oom.group=1`。媒体父组 `memory.max=536870912`、`pids.max=96`、swap 0。执行 30 秒、清理最多 2 秒。Worker 自身资源保护维持 MemAvailable 小于 256 MiB 或 PSI full avg10 大于 1 时拒绝。准入保存 unit 配置与父组实际值。任务启动后核对 decoder 实际值，取不到或不符即停止。 |
| B. 宿主机保护门禁 | 沿用上轮临时验收脚本的停止条件。MemAvailable 低于 768 MiB、memory PSI some 或 full avg10 非 0.00、或健康请求失败，任一触发即停止故障负载。准入要求连续 5 个间隔样本符合门禁，既有容器及服务健康，无异常 PID 或重启计数变化，最近 24 小时内核日志无未解释的宿主机 OOM。执行中发现宿主机 OOM、既有服务异常、资源采样失效或实际隔离不符，立即停止故障负载。上述 PSI 门禁来自上轮验收脚本。 |
| C. 观测指标 | 记录 API RSS、PID 和重启数，MemAvailable，PSI some/full avg10/60/300 与累计值，decoder、媒体父组及 system.slice 的内存计数、内核 OOM、既有容器与服务状态。API RSS 与压力变化按基线比较，本轮无单独批准的 RSS 或观测告警数值。 |

此前共享 Vultr 的相同负载已经触发 B，空载 1,085,744 KiB 只能说明预检时余量。正式执行前需要确认已有隔离环境能满足 B，或取得该共享环境可安全执行的证据。B 触发时控制器须立即停止发送负载，并通过事先核验的、仅作用于专用测试任务的现有隔离与清理路径终止活动负载。只退出客户端或控制器不足以确认 decoder 已停。保留触发原因、读数、停止动作、退出结果与隔离锁。停止后继续低成本只读观测，直至到期或记录完整；若宿主机需要终止全部观测，保留已落盘结果并记缺失区间。安全停止的轮次保留 **Not Verified**，禁止自动再注入。

## 2. 独立探测与事件时钟

在 API 所在 Linux 主机开独立会话，保持会话直至探测退出。在另一个会话启动未来获批的故障控制器。控制器清理范围只包含自身启动的测试负载，不发送信号给探测进程，也不删探测文件。正式执行前用无故障基线确认 50 ms 采样间隔可持续，且能覆盖预期的短清理窗口。达不到覆盖要求时暂停并重新评估采样方案。

```sh
python3 scripts/p09-oom-acceptance/health-probe.py \
  --port "$api_port" --run-id "$test_run_id" --log "$evidence_dir/health.jsonl" \
  --interval 0.05 --timeout 0.5 --duration 180
```

探测只访问 127.0.0.1 的 `GET /api/v1/health`，单进程串行请求，无请求积压。使用新文件，逐条刷新 JSONL。每条保留单调时钟、UTC、开始和结束、HTTP 状态、延迟、超时和连接错误。默认观测 180 秒，最长 300 秒，每请求有独立硬超时。等待探测写入启动记录并取得持续基线 200，再允许进入故障步骤。用相同 testRunId 分别保存 `health.jsonl`、`controller.jsonl`、API/Worker journal、内核记录及 PG 结果。控制器和观察员运行在同一主机，事件记录使用同一单调时钟及 UTC 锚点，journal 同时保存 boot ID 与单调、墙上时间戳。涉及 Mac 的请求只用其 UTC 辅助查找，窗口判定以 Linux 事件为准。

事件顺序为基线 → 请求提交及 Worker 接单 → 内核 memcg OOM → decoder 退出 → broker 清理 → 资源恢复 → 新请求通过 → 观测结束。故障窗口需有实际 OOM 到清理之间的成功探测，并覆盖前后直至恢复结束。逐条检查时序及最大采样间隔。缺少窗口内样本、存在日志截断、异常响应或 API PID/重启异常时，保留原始记录并维持 Not Verified。

## 3. 请求与 PostgreSQL 证据

预先生成唯一 testRunId、故障和恢复各自的 UUID 请求 ID、HTTP 幂等键与唯一资产名。两组标识分别登记。完成 D1 测试素材装配后、Promotion 前，将实际 projectId、Workflow Run ID（executionId）、Output ID、Material ID、素材 SHA-256、长度及来源快照写入 manifest。发送合法 `X-Request-ID`，核对响应头与 API journal。业务收据查询键固定为 `projectId / C02-04B-Promotion / image-output / outputId`。HTTP 幂等键与该查询键分别记录。

正式 Adapter 每次在运行时分配 Worker Task ID。manifest 中先标记待采集，收到证据后回填。关联必须能从同一个 POST 唯一追到正式 ingress 的 taskId 和 sourceDigest，再到同一个 broker 任务、decoder unit invocation/cgroup、内核事件和终态。现有日志可见部分终态 taskId，但当前未找到覆盖这些关联点、且能使正式 Promotion 的同一个 decoder 进入受控 OOM 的获批测试接缝。独立资格 socket 的 OOM 与另一个 Promotion 失败即使时间重合也不能成证。正式执行前需另审测试环境专用的关联和受控触发方案，验证身份校验、冻结契约、事务路径和正常发布条件均保持原样。若关联无法审计，停止在准备阶段。此处只交付证据规则，没有实现故障入口。

在实际请求前、故障终态和清理确认后各运行一次 [只读 PG 查询](../../../scripts/p09-oom-acceptance/promotion-evidence.sql)。第二次查询须早于恢复请求。用隔离库的只读身份执行，参数来自 manifest，输出落入独立证据文件。

```sh
psql -X -d "$acceptance_readonly_dsn" \
  -v project_id="$project_id" -v execution_id="$execution_id" \
  -v output_id="$output_id" -v material_id="$material_id" \
  -v asset_name="$asset_name" -v request_id="$request_id" \
  -f scripts/p09-oom-acceptance/promotion-evidence.sql
```

故障前后应返回同一条 D1 Output 及 Material，收据和版本结果均为零行，且该请求无 success 审计。版本查询用项目作用域及唯一资产名、Output 引用或 Material 关联捕获孤立结果。比较项目范围的业务表行数和内容指纹，确认资产、规格、版本、Material、引用与收据无部分变更。保留 HTTP 失败响应，但单凭 503 不通过事务断言。查询出错、基线含重用对象或项目有其他写入时，证据无效。

## 4. Worker 恢复验证

1. 核对故障 decoder 的 unit invocation 已退出，MainPID 为 0，专用 decoder cgroup 已消失且无残留 PID。核对 broker 清理成功、名额释放与隔离锁符合预期。锁仍存在或清理无法确认时停止，保留现场。
2. 连续 5 个间隔资源样本符合 B，核对既有服务无异常及 API PID、NRestarts 与基线一致。若资源未恢复，继续有界只读观测，到期仍保持 Not Verified。
3. 确认恢复 Output、Material 及请求身份与故障组不同。用恢复组参数先做 PG 基线，确认零收据和零关联版本。通过正式 POST 提交新 Output 一次。
4. 核对新 taskId 对应正式 ingress、broker 和 decoder 的本次处理，Worker 返回 verified，API 收到 201。运行恢复组 PG 查询，确认恰好一条收据和一个新版本，Receipt、版本及 Material 关联和来源一致。以新任务和 Worker 成功日志证明恢复。
5. 保存恢复后 API PID、NRestarts、资源和既有服务快照。确认恢复窗口内健康探测完整后结束观察，保留所有 JSONL、journal、SQL 输出和 manifest。

## 5. 演练与剩余风险

运行 `python3 scripts/p09-oom-acceptance/rehearse.py` 可复现无故障负载的本地演练。用独立 loopback HTTP stub 验证启动基线、HTTP 503、模拟保护事件后控制器 SIGKILL、探测继续记录超时及恢复 200、连接拒绝、到期和 SIGTERM 收尾。验证 JSONL 可逐行解析，时序及序号完整，控制器与探测分别落盘。演练中的 SIGKILL 只作用于一个等待进程。该演练验证观察员生命周期，正式故障控制器与隔离停止仍须在确定执行环境和测试接缝后做无故障演练。

本轮本地观察员演练通过。另在仅通过私有 Unix socket 访问的临时 PostgreSQL 实例应用仓库迁移，使用合成标识执行查询，全部查询正常完成并返回零行。该检查验证查询可在现有 schema 上执行，真实故障前后的数据比对留待正式验收。临时实例已停止。

待解决项是正式 Promotion 的受控 OOM 与 Task ID 关联接缝、满足原宿主机保护条件的执行环境，以及目标机采样对短故障窗口的覆盖能力。探测进程遭 SIGKILL 或主机掉电时可能缺少终止记录。已刷新样本可供复核，缺失的窗口不能判通过。

Media Worker S01–S08 **Accepted**，C02-04B **In Progress / Blocked for Final Acceptance**，P0-02 Worker 崩溃 **Pass**，decoder OOM **Not Verified**，D1 **未关闭**，E1-A **Accepted / Closed**，G03 **Planned**。阶段总表见 [Phase 09 验收状态](acceptance-status-2026-11-13.md)。
