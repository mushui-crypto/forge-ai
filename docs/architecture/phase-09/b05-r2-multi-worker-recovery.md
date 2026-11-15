# P09-B05-R2｜多 Worker 并发与崩溃恢复验收

日期：2026-11-12。范围仅 B05-R2；不执行 R3/R4，不调用 TokenBox/真实 Provider，不开放生产节点。以现有 P09-03 Approved ADR 的保守恢复语义为准，未知结果必须阻断自动重放。

## A. 环境与可重复入口

```bash
npm run test:p09-b05-r2
# 可选：导出清理前的完整测试证据，不含连接凭据
FORGE_R2_EVIDENCE_PATH=/tmp/forge-r2-evidence.json npm run test:p09-b05-r2
```

入口 `scripts/p09-b05-r2-multi-worker-recovery.mjs` 使用 Node test runner。该文件刻意不采用 `*.test.mjs` 名称，也未并入 `test:postgres`：故障专项独立运行，普通全量套件不会同时启动它。缺少配置、超时、断言失败或清理失败都会返回非零退出码，不会跳过失败。

- **PostgreSQL：** 只接受 `.env.postgres` 或显式 `DATABASE_URL_TEST` 指定的 `127.0.0.1/localhost:54330/forge_ai_test` 测试集群。连接失败时复用 `npm run db:test:up` 并轮询 `SELECT 1`；本轮未停服或重置共享实例。每次建立独有的 `forge_r2_<UUID>` 数据库，应用现有 001–019 migration。
- **HTTP：** 复用 R1 的 `scripts/lib/p09-b05-r1-process.mjs`，在独立 PID 和随机 loopback 端口上运行真实 `createForgeApi`/Router/Session/CSRF。用户、项目和 Execution 由 HTTP 创建，取消与查询也走 HTTP。v2 Definition 用受控 Repository fixture 写入。
- **Worker：** 每个场景启动 A/B 两个 OS 子进程，各有独立 `r2-worker-<PID>` ID、PG Pool 和实际 PostgreSQL backend PID。它们共用该场景的同一 Job 队列；复用 `WorkflowScheduler` 和生产 `startWorkerLoop`，不是两个 Promise 模拟 Worker，也不是第二套 Runtime。
- **配置：** 测试 Lease TTL=1 s，heartbeat=100 ms，poll=20 ms，节点 concurrency=2，Pool 上限每 Worker 6。Factory Registry 与 Executor 复用 R1，仅 `environment=test` 可启用。
- **隔离：** 子进程环境白名单为 PATH、NODE_ENV=test、FORGE_R2_TEST=1、NODE_NO_WARNINGS；不继承模型/存储凭据、不读取应用 `.env`。数据库 URL 仅经 IPC 传递，不进命令行或报告。R1 默认路径和参数保持原行为。
- **就绪/超时：** PG 探针、IPC ready（含 nonce/PID/Worker ID）和 HTTP health；状态轮询默认 15 s、自然 Lease 过期等待 5 s、单 HTTP 请求 5 s、整个专项 300 s。成功由真实检查点/数据库状态判定，sleep 仅是 20 ms 轮询间隔。

拓扑：父测试进程 → HTTP API 子进程 → 本轮 PostgreSQL；A/B 独立 Worker 同时访问 PostgreSQL，内部各自运行同一个 Scheduler/Fake Contract。每个场景结束先关闭自己的 Worker，下一场景再创建新进程，防止跨场景领取 Job。

### 测试钩子与安全清理

`scripts/lib/p09-b05-r2-hooks.mjs` 只能从显式 R2 测试子进程动态加载。它包装现有实例的 claim/renew/recover/begin/commit/finalize 和 Fake execute：检查点前后仍调用原方法，不替代其数据库事务、Lease、Fencing、状态或调度决策。没有生产 HTTP 故障入口，没有修改生产 Scheduler/Repository/恢复逻辑，没有新增生产 migration。

IPC Barrier 用一次性 token/本轮 nonce 精确暂停指定节点/阶段。屏蔽续租时阻塞调用原 renew 之前的检查点，不伪造续租成功，也不修改 `lease_expires_at`。到期由 PostgreSQL `clock_timestamp()` 与实际 Lease 比较确认。

所有调用/检查点/Claim 结果写入本轮私有 `r2_test.evidence` 表；其中 `executor.enter` 与实际 Fake 的 `fake.start` IPC 消息逐一核对。证据写入并不是业务成功记录；成功仍以原 Attempt commit 为准。

向 Worker 发信号前验证它是本轮 `fork` 返回的 ChildProcess、尚未退出，且 ready PID/nonce 一致。只通过该 ChildProcess handle 发 SIGKILL/SIGTERM，不枚举或终止外部进程。正常清理先释放测试 Barrier、stop/abort、等待 Worker 与续租写入 drain，再关闭 Pool。8 s 超时才对自身子进程强制清理并使测试失败。最后只 DROP 本轮成功 CREATE 且名称校验匹配的数据库，再确认其不存在；不停止 PG/RustFS、不清除其他测试库或用户数据。

## B. 并发、Lease 与 Fencing

### Claim 竞争

重复 5 轮。A/B 均到达真实 Claim 前的 Barrier 后一起释放，各自执行原 `WorkflowPersistence.claim()` 与 `FOR UPDATE SKIP LOCKED`。胜者停在 begin 前：数据库显示仅一个有效 Owner、fencing=1、Job attempt=1；另一进程 Claim 返回 null，不能创建实际 Attempt 或调用 Executor。释放胜者后只有一个成功 Attempt/一次调用；随后再次经历真实 Worker 轮询，成功输出和终态不变。

记录包含 Worker ID、OS PID、PG backend PID、Job ID、Claim 结果时间、Lease Owner/到期时间和 Fencing。具体本轮样本见下方证据表；完整可选 JSON 包含两进程所有 Claim 结果（含未获取 Lease 的 null 结果）。

### 正常续租

A 停在 Fake 执行检查点，同时保留 heartbeat；B 持续正常轮询。等待数据库时钟越过 A 初始 Lease 到期时间，并确认数据库 Lease 已实际延长且仍有效。B 不能 claim，Owner/Fencing 保持 A/1；释放 Barrier 后成功完成。

### 自然过期、接管与旧写入

A 已 claim、尚未 begin，阻塞 begin 和第一次 renew。数据库 Lease 自然过期后，B 通过真实 recoverExpired/claim 获得 fencing=2 的有效 Lease。分别让 B 最终 failed 与 cancelled，覆盖旧 Worker 不能覆盖新 Owner 的错误或取消状态。

每种终态均在三个阶段执行旧 A 的真实写入：**已过期但未接管、B 已接管、B 已终态**。每阶段调用 6 类现有 Repository 方法，共 36 次真实拒绝：

| 旧写入 | 拒绝方式 |
|---|---|
| `state.begin` | 当前 Owner/Token/有效期锁校验失败；诊断分类 STALE_LEASE |
| `state.commit` | 不允许旧 NodeRun 输出提交；诊断分类 STALE_LEASE |
| `state.finalize` | 不允许旧 Execution 终态提交；诊断分类 STALE_LEASE |
| `queue.finish` | SQL Lease/Fencing 条件不匹配，返回 false |
| `queue.release` | SQL Lease/Fencing 条件不匹配，返回 false |
| `queue.renew` | SQL Lease/Fencing/未过期条件不匹配，返回 false |

每组拒绝前后比较 Job 的业务状态、Execution、TaskRun、NodeRun、Attempt 和持久化调用记录，必须完全一致。B 正常 heartbeat 更新的 Lease 到期时间/updated_at 不算旧写入。测试诊断从现有 `PersistenceError.cause` 链识别 `WorkflowLeaseLost`，不修改生产错误或恢复策略。解除 A 阻塞后它仍不能启动新节点，A 的 Executor 调用数为 0。

## C. C1–C8 真实崩溃矩阵

八个场景均对经过 PID/nonce 核验的 A 发出真实 SIGKILL，确认 `exit.code=null`、`signal=SIGKILL`。除未 Claim 的 C1 外，B 在数据库确认 Lease 自然过期后才释放恢复循环。

| 场景 | 精确检查点 | 恢复后的 Execution / TaskRun / Job | 实际 Attempt / Fake 调用数 | 判定 |
|---|---|---|---|---|
| C1 Claim 前 | `before.claim` | succeeded / succeeded / completed；fence 0→1 | 1 / 1，全部由 B 执行 | Passed |
| C2 Claim 后、dispatch 前 | `after.claim`，未 begin | succeeded / succeeded / completed；fence 1→2 | 1 / 1，由 B 首次执行 | Passed |
| C3 Attempt/dispatch intent 已提交、Executor 前 | `after.begin` | paused / paused / outcome_unknown；fence 保持 1 | 1 unknown / **0 调用**；不重放 | Passed |
| C4 Fake 执行期间 | `executor.running`，原 Fake 已进入 10 s 可取消延迟 | paused / paused / outcome_unknown | 1 unknown / 1；B 调用 0 | Passed |
| C5 Executor 已返回、结果提交前 | `before.commit`，Scheduler 已收到并校验返回值 | paused / paused / outcome_unknown；输出未伪造为成功 | 1 unknown / 1；B 调用 0 | Passed |
| C6 A 节点成功、下游 B 推进前 | `after.commit(A)` | succeeded / succeeded / completed；fence 1→2 | 2 / 2；A、B 各执行一次 | Passed |
| C7 所有节点成功、Execution finalize 前 | `before.finalize` | succeeded / succeeded / completed；fence 1→2 | 1 / 1；接管只终结，不重跑节点 | Passed |
| C8 HTTP 取消已记录、Worker 崩溃 | Done 成功，Hold 在 `executor.running`，HTTP cancel 返回 202 后 kill | paused / paused / outcome_unknown；cancel_requested 保留 | 2 / 2；Done 保留成功，Never 不执行 | Passed |

**C3 的保守边界：** 领域 NodeRun 本就随 HTTP 创建；这里特指 NodeRun running 与实际 Attempt/dispatch intent 已原子持久化、尚未进入 Executor。测试知道调用为 0，生产数据库却只有“可能已 dispatch”的证据，因此仍须 unknown 阻断，不能借测试钩子绕过恢复规则。

**C8 的取消边界：** 已批准策略是 unresolved dispatch 优先于取消终结。HTTP 返回 paused + recoveryState=outcome_unknown + cancelRequested=true；这不是取消意图丢失，也不是成功。若没有未决 dispatch，取消可以恢复为 cancelled，见下一节。

另有独立 SIGTERM 场景：A 正在可取消 Fake 中，正常进程关闭触发 AbortSignal/drain，实际 Attempt cancelled，Execution/TaskRun/Job 一致 cancelled；B 后续轮询不能回退终态。此语义沿用当前 Worker.stop，不将 SIGTERM 称为透明续跑。

## D. 并行 DAG、取消竞争与数据一致性

### Diamond 两种恢复边界

A→B/C→D，B/C 同时 ready，Executor 证据的 active 峰值为 2，D 在依赖完成前始终 pending。

1. **C 未提交时 kill：** A/B 已提交成功，C 已 dispatch 但未提交，D 尚未调用。B Worker 执行恢复事务，将整个 Execution/TaskRun paused、Job outcome_unknown；A/B 的 Attempt、输出、时间、旧 fence 全部原样保留；总调用 3，D=0，没有盲目重跑 C。
2. **B/C 均已提交时 kill：** 停在 B/C 两个 after.commit 检查点，D 尚未 dispatch。接管 fence 1→2，只执行 D，输入为 `{in:['AB','AC']}`。A/B/C 的旧成功 Attempt 不变，总调用 4、每节点一次，全部聚合最终成功。

未知结果路径中，B 接手的是 **恢复检查与安全阻断**，不会 Claim 一个已进入 outcome_unknown 的 Job；不能宣称它取得了新的执行 Lease。安全检查点路径才会 requeue/Claim 并增加 Token。全程使用原 Execution/Job IDs，没有另建 Execution 冒充恢复。

### HTTP 取消与接管竞争

3 轮：A 已提交 Done、未 dispatch Never；kill A，等待自然过期，并发释放 B 的 recover Barrier 与发送真实 HTTP cancel。合法结果可以是恢复先看到取消（fence 保持 1），也可以是 B 先 Claim（fence 变 2）后看到取消。两者均要求：

- cancel_requested 持久化，HTTP 返回 200 或 202；
- Done 成功记录完整保留；Never cancelled，零 Executor 调用；
- Execution/TaskRun/Job 全为 cancelled；无 Completed；
- B 至少再执行 3 次实际恢复/Claim 轮询后，业务状态与调用数完全不变。

初轮已观察到两种时序；不依赖某个固定竞态结果才判成功。Fencing 专项另确定性覆盖 B 已持有新 Lease 后的取消。

### 持久化一致性与 HTTP

所有场景断言项目内 Execution/Workflow Job 各只有一行、接管前后 NodeRun ID 不变且不重复、每个 `(node_run_id, attempt)` 唯一。成功历史跨接管保持原 Fencing，而后续新节点使用新 Fencing，不篡改旧证据以伪造统一 Token。

HTTP detail/nodes/logs 与 PG 对照：NodeRun 数量/状态一致，日志含 queued、claimed、dispatch、节点提交、requeued/终态安全事件；API 最后一条业务结果与 Job 状态相符。终态/unknown Job 不保留 Lease Owner/过期时间。unknown 的领域 NodeRun 仍保留最后的 running dispatch 状态，实际 Attempt 为 outcome_unknown、Execution/TaskRun 为 paused；未新增未经批准的 NodeRun 枚举，不能只看 NodeRun running 就声称它仍在执行。

## E. 副作用与生产隔离

三类计数分别验证：

- **NodeRun/Attempt 行：** 业务持久化记录，独立查表和唯一性断言；C3 可以有一个 unknown Attempt 但零 Executor 调用。
- **Executor 调用：** 在私有测试表持久化 executor.enter，并与原 Fake 的入口消息一一核对；SIGKILL 后仍可读。成功节点不重复执行，恢复 Worker 不调用 unresolved 节点。
- **外部副作用：** 本轮为 0。Fake 只生成 JSON，不调用 Provider、不创建生成 AssetVersion。子进程 fetch 被阻止，阻止尝试也写入测试证据；正常退出报告与数据库均要求出站 HTTP 尝试为 0。

内置 9 个生产节点依旧不可执行；R1 回归覆盖默认 Registry API 不能通过请求参数选择 Fake。测试入口/Hook 不在生产 import graph 或前端 dist 中，也没有 HTTP 控制通道。

**不宣称外部副作用 exactly-once。** dispatch 后结果不明时只证明自动重放被阻断、没有伪造成功；真实 Provider 的幂等/对账及人工 outcome_unknown 恢复仍未实现或未验收。

## F. 验证与具体证据

23 个子场景加 1 个父测试，共 24 项。首轮专项 24 passed / 0 failed / 0 skipped；补强导出证据、实际 Fake 入口核对后仍 24/24。没有跳过、放宽原有断言或改写生产恢复语义。

R1、R2、npm test、test:postgres 均完成两轮验证；各套件串行运行、不重叠。最后把 C5 精确到 Scheduler 已收到并校验 Executor 输出的 before.commit 检查点，并加强项目内唯一 Execution/Job 与 NodeRun ID 不变断言，另复跑两轮 R2。最终数值如下：

| 命令 | 第 1 轮 total/pass/fail/skip | 第 2 轮 total/pass/fail/skip |
|---|---|---|
| `npm run test:p09-b05-r1` | 21 / 21 / 0 / 0 | 21 / 21 / 0 / 0 |
| `npm run test:p09-b05-r2` | 24 / 24 / 0 / 0 | 24 / 24 / 0 / 0 |
| `npm test` | 410 / 410 / 0 / 0 | 410 / 410 / 0 / 0 |
| `npm run test:postgres` | 226 / 226 / 0 / 0 | 226 / 226 / 0 / 0 |

Typecheck、Lint、Build、`git diff --check` 均通过；生产源码与前端 dist 中未发现 R2 故障钩子/私有证据表引用。新增未跟踪文件另做尾随空白检查通过。R2 不包含在普通全量计数中，必须单独执行。

<!-- R2_EVIDENCE_START -->
最终证据样本来自最终版本第二轮专项。PostgreSQL **17.11**，HTTP API PID **34820**，临时数据库 `forge_r2_c21d5db8fc7844dc9d5fafc627a4790a`；本轮 45 个子进程（1 API + 22 对 Worker）均已退出，数据库已 DROP 并确认不存在。以下 PID/ID 是本次验证历史证据，不是可继续操作的存活进程。

Claim 竞争五轮（Worker ID 均为 `r2-worker-<PID>`）：

| 轮次 | A / B OS PID | A / B PG backend PID | Job ID | 成功 Claim 时间（UTC） | 唯一 Owner / Token |
|---|---|---|---|---|---|
| claim-1 | 34823 / 34824 | 45624 / 45625 | `051a8aef-cf73-5958-b7fe-9ef9c9f3bd25` | 2026-11-11T17:14:04.254Z | r2-worker-34824 / 1 |
| claim-2 | 34827 / 34828 | 45627 / 45628 | `eccb25ae-54ba-5898-81c3-c724db3c05fa` | 2026-11-11T17:14:04.889Z | r2-worker-34827 / 1 |
| claim-3 | 34829 / 34830 | 45630 / 45629 | `f626931e-7292-5b51-aa5a-f3d1b52f650a` | 2026-11-11T17:14:05.547Z | r2-worker-34829 / 1 |
| claim-4 | 34833 / 34834 | 45631 / 45632 | `05006e68-8bd0-5316-98f2-b35d5894908b` | 2026-11-11T17:14:06.227Z | r2-worker-34833 / 1 |
| claim-5 | 34837 / 34838 | 45633 / 45634 | `6777c425-d817-5923-a006-15430298e078` | 2026-11-11T17:14:06.842Z | r2-worker-34837 / 1 |

每轮另一个 Worker 的 Claim 返回 null，且其调用数为 0；所有 Job 最后只有 1 个成功 Attempt、1 次实际 Fake 调用。

C1–C8 信号与恢复证据：

| 场景 | SIGKILL A PID / 恢复 B PID | Job ID | Job 前→后 | Fencing 前→后 | 实际 Attempt / 调用数 |
|---|---|---|---|---|---|
| C1 | 34854 / 34855 | `526bdbc7-8f6f-556d-8913-f6e982c75e36` | queued → completed | 0 → 1 | 1 / 1 |
| C2 | 34856 / 34857 | `b937cd80-080b-5f7e-912d-370702661535` | running → completed | 1 → 2 | 1 / 1 |
| C3 | 34858 / 34859 | `b33a05ed-3a8f-5975-b7d8-73c7c9e48bc0` | running → outcome_unknown | 1 → 1 | 1 / 0 |
| C4 | 34865 / 34866 | `41361eb2-1256-5370-b52c-85078be2dce3` | running → outcome_unknown | 1 → 1 | 1 / 1 |
| C5 | 34867 / 34868 | `5a483454-06e2-5bca-b45e-818e2d96d15b` | running → outcome_unknown | 1 → 1 | 1 / 1 |
| C6 | 34869 / 34870 | `b3238d7b-f37e-5940-8e4c-e9523da8b7fc` | running → completed | 1 → 2 | 2 / 2 |
| C7 | 34871 / 34872 | `143e08d0-81ae-5273-96a8-119d9b9fcea3` | running → completed | 1 → 2 | 1 / 1 |
| C8 | 34875 / 34876 | `32c439b7-8adc-58f9-b400-794f48b0fd4b` | running → outcome_unknown | 1 → 1 | 2 / 2 |

正常续租样本：Job `80756150-a2ca-5c93-b638-39113fd9450c` 的初始到期时间 `2026-11-11T17:14:08.475Z`，观测时已续至 `2026-11-11T17:14:09.396Z`；数据库时钟已越过初始到期时间，但当前 Lease 仍有效，B 未获得 Claim。

旧 Worker 写入拒绝共 **36 次**，覆盖两个不同的新 Owner 终态，每个终态下三个阶段、每阶段六类真实 Repository 写入。所有拒绝均归类 STALE_LEASE，前后业务快照不变。

信号总计：**13 次 SIGKILL、1 次显式 SIGTERM**；SIGTERM 目标 PID `34900`，正常退出码 0，Job `2962ce97-183d-582d-9934-45119abb22c1` 保持 cancelled。常规场景清理的 SIGTERM 不混入该故障场景计数。持久化实际 Fake 调用共 **27 次**，每个成功节点最多一次，恢复阶段对 unknown 节点调用 0 次；出站 HTTP 尝试 **0**。

完整本机导出：`/tmp/forge-r2-exact-round2.json`，包含 Execution/Job/TaskRun IDs、前后 NodeRun IDs/状态、Attempt/调用记录、Claim null/成功结果、Lease、Fencing、36 次拒绝与追加式业务 Event。该路径是本次本机证据；可用本报告顶部命令在新隔离数据库重现。
<!-- R2_EVIDENCE_END -->

## G. 风险与退出边界

- **Blocker：** R2 已验证范围无阻断项；B05 整体仍缺 R3/R4 的对应证据，不能关闭 B05/P09-B。
- **High：** unknown 需要人工核查，当前无正式恢复/对账 API；真实 Provider 副作用安全及 exactly-once 不在本轮保证范围。
- **Medium：** 生产启动入口仍是 API 进程内 Worker；本轮多 OS 进程测试不等于正式多实例部署、容量/背压/监控验收。PG 网络故障、迁移中断/升级矩阵和压力测试未执行。
- **Low：** 专项依赖本地 Docker/测试集群及 CREATE DATABASE 权限；故障钩子与证据表只用于显式测试环境。测试成功会删除自己的数据库，长期证据需选择导出文件。

本轮仅 R2；无 Canvas/P09-C/商业化改动，无新增依赖或生产 migration，无真实付费调用，保留已有未提交修改，不自动提交或合并。R2 技术前置条件已满足，可在本轮验收确认后进入 B05-R3；当前停止等待验收，未启动 R3/R4。
