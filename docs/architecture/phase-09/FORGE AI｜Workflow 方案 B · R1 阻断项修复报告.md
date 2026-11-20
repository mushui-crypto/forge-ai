# FORGE AI｜Workflow 方案 B · R1 阻断项修复报告

2026-11-20（北京时间）。分支 `codex/workflow-detail-and-resolution`，HEAD `69751969bdfabb736316aef798ba32102e3fdcc5`。开工时有 93 个已跟踪文件修改、98 个未跟踪文件、0 个暂存文件。测试在隔离快照中运行，业务验证使用合成输入。 [全阶段最终验收报告](FORGE%20AI｜Workflow%20方案%20B%20全阶段最终验收报告.md)

| 项目 | 结论 | 依据 |
| --- | --- | --- |
| R1-01 | **已修复（隔离测试环境）** | 运行期间只启用当前版本。旧容器无自动重启，私有队列与历史环境分离。同版重启恢复且零重复派发。 |
| R1-02 | **已修复** | Broker 为状态查询保留可用预算，只有终态证据支持时才返回 `Timeout`。监控未知仍返回 `Unknown` 并保留隔离锁。 |
| R1-03 | **测试已修正** | 两项断言落后于已合入的执行合同。更新断言，保留 Canvas 作用域、未授权、跨项目和输入类型校验。 |
| 进入 R2 | **具备条件** | R1-01 在已确认的统一新版方案下完成，保持停在 R1。 |

## 实际修改文件

| 文件 | 修改 |
| --- | --- |
| [runtime.py](../../../scripts/p09-media-worker/runtime.py) | 修正 Promotion 监控轮询预算、终态取证和响应分类。 |
| [failure-classification-test.py](../../../scripts/p09-media-worker/failure-classification-test.py) | 覆盖可归因的超时、提前退出和终态无法归因。 |
| [p09-d-model-safety.test.mjs](../../../scripts/p09-d-model-safety.test.mjs) | 更新 D01-A 与 D01-B 的合同断言，补上普通 Run 的实际派发和写入边界检查。 |
| 本报告 | 记录结论、测试与待确认事项。 |

## R1-01 · 旧消费者领取新版任务（首轮诊断）

`server_workflow_jobs` 的普通任务与新版托管 Output 都是 `queued`。旧二进制的领取 SQL 只读取队列状态和可选项目范围，使用 `FOR UPDATE SKIP LOCKED`，不读取执行快照或能力。新版的 `canvasOutput.version=1` 和具体的 Registry、Executor、Adapter 绑定记录在冻结快照内。现有 `waiting_approval` 和 `outcome_unknown` 各有审批与恢复语义，不能充当隐藏队列。领取和恢复均需要考虑旧消费者继续连着同一库的情况。 [领取 SQL](../../../server/src/modules/worker/lease.ts) · [Workflow 持久化和恢复](../../../server/src/modules/workflow-runtime/persistence.ts) · [调度器](../../../server/src/modules/workflow-runtime/scheduler.ts)

阶段 B 再次复现反例。旧 Registry 领取托管作业后无法解析新版绑定，Run 失败，Provider 派发为 0，历史为空。该测试通过代表反例成功复现。旧普通 Workflow 的兼容回归、当前 Registry 执行新版、已发布 Slot 恢复和历史保持均通过。旧消费者隔离及混合消费者并存防误领仍未满足。领取、恢复、Registry 和 SQL schema 在本轮保持原状。

**首轮建议。** 先铺底，再开放新版写入。第一步让所有实际消费进程升级到理解快照的领取代码。复用现有锁与排序，并在查询锁定行前按冻结的 `canvasOutput` 版本及当前 Registry 能力过滤，普通作业沿用原条件。复核过期租约恢复的同类约束。第二步确认所有仍运行原始领取 SQL 的独立 Worker 与 API 内轮询器均已退出，才允许新版命令入队。此方案无需改表，可验证「带保护但缺新版执行器」与「支持新版」两类进程并存。若要求未经升级的旧二进制也持续从同一数据库队列领取，需要数据层明确隔离旧进程对新版行的可见性，另行确认设计与迁移权限。本轮未开始两种方案的实现。

## R1-02 · Promotion 超时分类

修复前用正式 systemd 夹具独立重现。执行预算临近 30 秒时，循环仍用几毫秒的剩余时间启动 `systemctl show`。子进程超时被监控层归为 `monitor_unavailable`。Broker 随后向专用叶组发出 kill，同一 invocation 以 SIGKILL 退出、物理清理确认，原请求仍收到 503 `MEDIA_WORKER_UNAVAILABLE`，证据分类为 `Unknown` 且 latch 保留。旧分类对实际缺失的监控证据是正确的。根因是状态查询在不可用的时间预算内被启动。

修复后，距执行截止少于 50 ms 时，Broker 不再启动新的状态读取子进程。30 秒执行界限、2 秒清理预算、专用叶组 kill 与 systemd 的独立上限继续生效。对于已经启动的 Promotion，超时必须由同一 invocation 的 systemd 超时终态支持，或由可归因的 Broker kill 和之后的 SIGKILL 退出支持。提前退出、身份无法匹配和 OOM 证据冲突仍保持不确定。物理清理与证据核验完成前保留隔离锁。真正的监控读取失败仍为 `Unknown`，保留隔离锁。 [Broker 与分类](../../../scripts/p09-media-worker/runtime.py) · [正式验证场景](../../../scripts/p09-oom-acceptance/formal/promotion.mjs)

风险边界是截止前最多 50 ms 内没有新启动的轮询；终态仍由同一 invocation 和退出时间约束。若最终证据不足，可能得到 `Unknown` 并进入隔离。修复前完整矩阵还出现过一次不同的 `oom-during` 观测波动。该次只取得 SIGKILL，缺少能归因到单一叶组的证据，结果为 `Unknown`。本轮保留该记录并维持原有 OOM 分类规则。

## R1-03 · 两项旧合同断言

- **D01-A。** 两个普通 schema v1 Image 生成器使用同一个提示词，无画布输入或写回节点。历史提交 `550d9b4`（#39）移除了旧的同类生成器数量限制，仍执行全图总量、项目授权和能力门禁。通用入口的 202 正确。测试现在验证未授权为 404，Owner 取得 202 且 Run 完成，两个节点各派发一次。原 Canvas 路径仍验证并发重放幂等、跨项目拒绝、Invocation 和 Slot。
- **D01-B。** 历史提交 `e30b86c`（#41）确立普通 Image 可以由提示词或参考图驱动。断开参考边后，合法提示词仍连接，固定画布作用域的 Preflight 200 正确。测试验证预检识别固定 revision 和一个生成器且产生零派发，通用入口仍拒绝含固定 Canvas 来源或写回的图。错类型连线、无效来源、越权、旧 revision 拒绝以及恢复参考图后的冻结输入回归均保留。

[执行校验](../../../server/src/modules/workflow-runtime/api.ts) · [Image Manifest](../../../server/src/modules/workflow-runtime/d2-text.ts) · [P09-D 测试](../../../scripts/p09-d-model-safety.test.mjs)

## 定向验证

测试计数包含 Node 父用例。基线与复跑另列。Linux 使用独立 PostgreSQL、RustFS 与 cgroup v2。正式夹具仅在临时副本注入测试桶配置。超时基线探查通过临时夹具只选择既有 timeout 场景，缩短复现路径。日志在 `/tmp/forge-r1.cWbv1n/logs`。

| 检查 | 总数 | 通过 | 失败 | 跳过 | 取消 | 结果 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 修复前正式 Promotion 矩阵 | 4 | 2 | 2 | 0 | 0 | 正常和 OOM-before 通过，OOM-during 归因为 Unknown，夹具提前停止。 |
| 修复前正式 timeout 专项 | 2 | 0 | 2 | 0 | 0 | timeout 和父用例失败，稳定重现原问题。 |
| Promotion 分类单测 | 9 | 9 | 0 | 0 | 0 | 明确超时、提前退出、身份不符、监控未知、OOM 和崩溃。 |
| P09-D Linux HTTP / Worker | 13 | 13 | 0 | 0 | 0 | 含修正的两项合同，测试 Provider。 |
| Image Executor 直接回归 | 10 | 10 | 0 | 0 | 0 | 引用、资质、安全分发及版本兼容。 |
| 阶段 B + B02/B04 PostgreSQL/Worker | 98 | 98 | 0 | 0 | 0 | 验证当前执行、旧普通任务、并发、恢复、历史。旧 Registry 误领是按预期复现的反例。 |
| 修复后正式 Promotion 完整矩阵 | 11 | 11 | 0 | 0 | 0 | 最终版通过正常、明确超时、监控未知、OOM、崩溃及并发。 |
| Typecheck、Lint、Production Build | 3 | 3 | 0 | 0 | 0 | 独立快照的三个命令均以 0 退出。 |

修复后的正式 timeout 用例在约 30.001 秒作出决策，终态匹配同一 invocation，清理确认、latch 释放，API 返回 503 `MEDIA_WORKER_TIMEOUT`。独立注入的监控故障仍为 503 `MEDIA_WORKER_UNAVAILABLE` / `Unknown`。该用例同样确认 cgroup 已清理，并保留 latch。两个故障场景均未写入新 AssetVersion 或 Promotion 回执。正常请求和并发请求完成持久化。

## 首轮 R1 停止点（历史）

首轮结束时，R1-01 仍需确认是接受铺底升级的部署约束，还是必须允许未经修改的旧二进制与新版同队列。现有旧进程误领是本轮遗留阻断项。R1-02 增加了末端轮询窗口并收紧证据要求，确认超时仍及时结束，真实不确定情况继续隔离。R1-03 仅改变测试。未新增迁移，未运行全量 721 项或 W02/W03 Chrome，未连接生产，真实模型生成 0 次。未提交、创建 PR、合并或部署。停在 R1，等待确认。

## R1-01 收尾 · 统一新版消费者

2026-11-20（北京时间）。按已确认方案，以单一当前版本完成隔离测试环境验收。开工分支和 HEAD 与上文一致，快照包含工作区内的方案 B 实现。当前源码指纹为 `8bf22905c218d57d78bfc879545828412113a5f5e74af923b1d12fbc3c35a67a`，按 `server/src` 和 `src` 文件路径排序后计算。LinuxKit 6.12.76、Node 22.23.5、PostgreSQL 17.11，使用现有 Schema 与迁移 034。034 在测试库的记录 checksum 与工作区文件一致，为 `79b159db992c45e352e24e1bf3a6601cfd71e286cc40395bf87085327e2c0992`。

### 消费者与自动重启审查

| 范围 | 发现与处理 |
| --- | --- |
| macOS 独立 Workflow Worker、API 轮询器和后台消费者 | 未发现 FORGE Workflow 领取进程。核对了 Node 进程、父进程、监听端口、已注册的 launchd 作业和本机 cron。工作目录为 FORGE 的 Node PID 1638 属于 Context7 MCP。历史 API 端口 5420、43318 无监听。 |
| 历史 API 容器 `forge-workflow-5420-linux` | 已退出，PID 0，Docker restart 为 `no`，自动重启次数 0。Shell 启动 `server/src/index.ts`，Text 开启，数据库目标为 `host.docker.internal:54329/forge_ai_dev` 的 `server_workflow_jobs`。镜像为 `forge-output-worker-systemd`（`sha256:9b322eacbd78…`），应用源码绑定工作区，历史启动对应的精确源码 SHA 无法从容器恢复。 |
| 历史媒体和 D01 容器 | `forge-live-output-media` 及 12 个 `forge-d01-*` 应用/夹具容器均已退出，PID 0，restart 为 `no`，自动重启次数 0。沿用同一基础镜像，以脚本或 Shell 启动，业务源码未固定历史 SHA。两个 D01 B04 夹具元数据指向回环 `54330/forge_ai_test`，其余历史目标未固定在可读容器元数据中。 |
| Docker、systemd 与共享基础设施 | `default` 和 `desktop-linux` 指向同一个 Docker daemon。macOS 无本机 systemd，运行中的 Docker 容器中未发现 FORGE systemd 消费者。仓库中的 systemd 媒体单元承担 Broker、Decoder 与 Promotion，不领取 Workflow DB 队列。FORGE 共享 PostgreSQL dev/test 与 RustFS 的 Linux VM PID 分别为 870、869、867，restart 为 `unless-stopped`，它们提供数据服务。两个 PostgreSQL 集群的只读审查均显示无其他客户端。 |

**停止的旧消费者为 0 个。** 已识别的历史进程在开工前已退出，没有为验证重新启动旧版本。共享基础设施及无关进程保持运行。

### 数据重置范围

共享测试集群含多轮验收、预览和历史供应商测试。数据库名称、连接状态和容器归属不足以证明各 Run 与共享桶对象的删除范围，本轮在该处停止清理。现有 Run、NodeRun、Attempt、任务、历史及对象的删除数均为 **0**。未执行 `TRUNCATE`、`DROP DATABASE` 或批量存储删除。

以新建的全空 PostgreSQL 实例和私有 RustFS 桶完成隔离重置。迁移后核对 Run、队列 Job、Slot、Output 历史全部为零，再创建合成测试数据。仅使用本轮新建的内部网络、临时容器和 tmpfs。验证后关闭并移除这些带本轮所有权标签的临时资源，保留本地日志。

### 新版消费者与结果

- 验证网络、数据库和容器取证为 内部网络 `forge-r101-07ae050cbed4b019`、队列库 `forge_output_b_fixture_07ae050cbed4b019`，容器使用同一前缀。网络为 Docker 内部网络，只有应用、PostgreSQL 和 RustFS 三个成员，无宿主映射端口。容器自动重启均为 `no`，应用只使用本轮数据库和测试桶。验证时 PostgreSQL 会话只出现测试 HTTP 入口和当前轮询器，单独的 HTTP 入口没有启动轮询。
- 通过当前源码的 `createForgeServer` 启动真实的进程内 Workflow 轮询器，Text 能力开启，显式注入测试 Text/Image Provider，Agent 后台消费者未启动，并发为 1。首进程容器内 PID 53，替代进程 PID 86，两者使用同一工作区快照。两进程均核验 Text 与 Image 托管 Manifest 和对应 Executor 可解析，Registry/Adapter 版本均带 `-canvas-output-v1` 后缀。没有独立 Worker 与轮询器同时消费该队列。
- **Text 通过。** 新版轮询器正常领取，成功写入 1 条 NodeAttempt、1 个 Slot、1 条历史。通过 HTTP 回读原文本。幂等重放返回原 Run。
- **Image 通过。** 私有 RustFS 持久化 7×5 PNG。Slot 已提交而历史尚未写入时，测试终止首个当前进程。确认其 PostgreSQL 会话消失后启动同版新 PID，等待自然租约到期。从确认旧会话断开到完成核对约 31.3 秒。新进程恢复并再次领取同一队列 Job，补齐终态和历史，复用原 Slot。HTTP 读回与 Slot 的 SHA-256 一致。
- **无重复派发。** 两个 Run 各有 1 个 NodeAttempt、1 条模型 Invocation、1 个 Slot 和 1 条历史。Text 领取 1 次，Image 原进程与替代进程各领取 1 次。测试 Provider 实际调用 Text 1 次、Image 1 次，重启、恢复与重放新增调用均为 0。领取审计中的所有 Worker ID 只对应这两个当前版本 PID。
- **旧进程隔离通过。** 旧容器始终停止，配置的目标库与新内部队列分离。该队列只允许本轮已核对的网络成员连接，运行期间无旧消费者或意外领取记录。此结论适用于已审查的本机隔离环境。未来切换到其他队列实例时，仍须验证同一条件。

定向测试 1 项通过，0 失败、0 跳过、0 取消。启动诊断中，RustFS 临时挂载权限和夹具对 Registry 数量、恢复领取次数的预期经修正后复跑，业务源码未改动。证据在 `/tmp/forge-r101.LP5bow/logs/r101-final`。未运行全量测试，未触发真实模型请求。

**R1-01 已修复，范围为统一新版消费者的隔离测试环境。** 验收条件已满足，可以进入 R2，当前停在 R1 等待指令。未修改业务代码、队列架构或迁移，未提交、合并或部署生产。
