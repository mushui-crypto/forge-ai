# P09-B05-R3｜基础设施故障与迁移恢复验收

日期：2026-11-12。范围仅 R3；沿用 P09-03/P09-05 Approved ADR、原 HTTP Router、WorkflowScheduler、Repository 和 Migration Runner。没有调用真实 Provider/TokenBox，没有修改 Canvas UI 或执行 R4/P09-C。

## A. 环境与复现

```bash
npm run test:p09-b05-r3
# 可选：保留本机证据；只包含测试生成记录，不包含连接凭据
FORGE_R3_EVIDENCE_PATH=/tmp/forge-r3-evidence.json npm run test:p09-b05-r3
```

专项入口 `scripts/p09-b05-r3-infrastructure-recovery.mjs` 不采用 `*.test.mjs` 命名，不并入 `test:postgres`，故障专项与普通测试串行运行。缺少 Docker、启动失败、断言失败、清理失败均返回非零，不跳过。

- 每轮创建两个专用容器：PostgreSQL `postgres:17-alpine` 与 RustFS `rustfs/rustfs:latest`。名称为 `forge-r3-<随机 run ID>-pg/s3`，带 `forge.r3.run`、`forge.r3.test` 归属标签。使用随机可用的 loopback 端口，显式保留端口映射以支持 stop/start；未停止共享开发 PG/RustFS。
- PG 数据和 RustFS 数据仅来自本轮新容器；未读取 `.env.postgres` 或复用业务数据。密码在内存随机生成，配置直接传给本轮容器/客户端，不写入报告。容器由精确 ID + 名称 + 标签核验后操作，结束 `rm -f -v`，验证 ID 不再存在。
- 真实 HTTP API 在随机 loopback 端口运行，通过 Session/CSRF 注册、创建项目与 Execution、查询状态。v2 Definition 使用 R1 Fake Registry 和 Repository fixture。API/Worker 在测试应用进程内组合，沿用现有生产组合方式；R3 不将其宣称为新一轮多 OS Worker 竞争测试（该项由 R2 回归承担）。
- `scripts/lib/p09-b05-r3-infra.mjs` 中的 TCP 代理解析 PostgreSQL 协议边界，SQL 原样转发，不替换 Repository 返回值。可在 SQL 发送前断开，或吞掉指定语句/COMMIT 的全部响应并在 ReadyForQuery 时断开两端 socket。后一模式真实执行了 COMMIT，但应用未收到确认。故障后拒绝该代理的新连接，恢复由测试显式开启。
- Worker 使用原 Scheduler、TTL=1 s、heartbeat=100 ms、concurrency=2。恢复等待数据库实际 Lease 过期，不修改到期时间。Fake 无 S3 依赖；存储专项单独使用现有 S3StorageAdapter/StorageService。
- 整体测试上限 600 s；HTTP 8 s、PG 建连 700 ms、状态轮询默认 15 s、自然 Lease 到期 5 s、Docker 命令 60 s、S3 readiness 45 s。网络恢复探针有截止时间，未增加自动重放业务事务。

## B. PostgreSQL 故障矩阵

| 场景 | 真实故障位置 | 核验结果 |
|---|---|---|
| PG-01 | 创建前关闭 API 代理全部连接并拒绝新连接 | HTTP 503/SERVICE_UNAVAILABLE；Execution/Snapshot/Job/Event 均 0；恢复后同一请求合法创建并完成 |
| PG-02a | 创建事务已写 Execution、即将插入 Snapshot 时断连 | 事务回滚；四类记录均 0；相同 Idempotency Key 重试创建一次 |
| PG-02b | 创建事务 COMMIT 成功，确认报文被代理吞掉 | 初次 HTTP 503，但四类记录各 1；同 Key 重试 HTTP 200/replayed=true，确认原 Execution/Job，不重复创建 |
| PG-03 | Claim 更新 Lease 后、写 claimed Event 前断连 | Owner/Fencing/Claim 事务一并回滚，Owner=null/fence=0；恢复后正常 claim/完成，fence=1 |
| PG-04 | 真实续租 UPDATE 发送时断连 | heartbeat 标记 Lease 丢失；尚未 dispatch 的 Worker 不调用 Fake；自然到期后新 Owner fence=2 完成；旧 Token renew/finish/finalize 真实 SQL 均拒绝 |
| PG-05a | Fake 已返回，Attempt 结果 UPDATE 前断连 | 不当作成功；到期恢复为 paused/outcome_unknown；1 Attempt、1 调用，无成功输出、不重放 |
| PG-05b | NodeRun 结果事务 COMMIT 成功但确认丢失 | 已提交成功输出保留；到期后仅补终结，1 Attempt、1 调用，不重跑节点 |
| PG-06a | NodeRun 已成功，终结事务更新 Job 前断连 | Execution/TaskRun 的未提交终态回滚；到期后恢复完成，NodeRun 不重跑 |
| PG-06b | 最终事务 COMMIT 成功但确认丢失 | Job/Execution/TaskRun 已一致终结；恢复不回退，后续三轮轮询不重跑 |
| Pool | 专用 PG 容器实际 stop/start，既有连接失效 | 同一 HTTP 实例和同一 Worker poll loop 恢复，无应用重启；错误分类 UNAVAILABLE，故障轮询指数退避 |

`worker.runOnce` 用于精确故障场景，调用完整生产 recover/claim/schedule 路径，不直接伪造终态；Pool 场景还运行生产 `startWorkerLoop`。每次业务操作只尝试一次，创建重试由测试显式使用原幂等键。常驻 Worker 的后续队列探测不是重放未知外部调用：故障退避从 interval×2 增长到上限 30 s，成功探测后恢复正常间隔；不会无限循环一个事务。专项实测连续三次错误间隔递增并检查错误分类。

## C. RustFS / S3

| 场景 | 注入与结果 |
|---|---|
| S3-01 | 本地网关 `/health`=200，S3 路径=503；Bucket Probe 必须失败，调用 putObject 也不能越过 readiness 去发送对象写入。开放转发后，同一个 Adapter 的 Probe 成功；真实签名请求转发至本轮 RustFS |
| S3-02 | 使用 StorageService 创建真实对象与 Material/AssetVersion 引用，再删除本轮该测试对象；inspect 返回 NoSuchKey，AssetVersion 行与引用不变，不能返回空素材伪装成功 |
| S3-03 | 停止专用 RustFS，saveGenerated 写入失败；事务不新增成功 Material，AssetVersion 不变；storage_orphan_objects 保留 pending 诊断 |
| S3-04 | outage 期间读取失败；启动同一 RustFS，重新进行真实 Bucket Probe；原 StorageService/Adapter 恢复写入与校验读取 |

S3 故障测试不触碰全局 `forge-ai-p085e-rustfs-test`。缺失对象仍有引用是明确错误状态，本轮不自动删除历史引用，也不宣称已实现对象对账修复。

## D. Migration

| 场景 | 核验 |
|---|---|
| M-01 | 全新数据库通过原 migratePostgres 完整应用 001–020；Ledger 文件名/checksum 与磁盘 SQL 完全一致 |
| M-02 | fixture 建立 001–016 的真实旧 Schema，包含旧 Agent Job、WorkflowExecution、TaskRun/Compatibility Plan、AssetVersion；原 Runner 追加 017–020，逐行保留历史；旧 Agent Job 新 fence 默认为 0 |
| M-03 | 重复执行 Runner 两次，Ledger（含 applied_at）、列与约束完全不变 |
| M-04 | 分别在 017/018/019/020 原 DDL 执行成功后、Ledger 写入前，通过测试 wrapper 在同一真实事务执行 SELECT 1/0；Schema/Ledger 回滚至之前状态，恢复迁移成功，旧业务记录不变 |
| M-05 | 分别在 017/018/019/020 原 DDL 已执行、Ledger 尚未写入时真实 TCP 断连；Runner 报错，事务回滚，无半完成 Schema 或错误成功 Ledger |
| M-06 | 每个断连点恢复代理后重跑同一 Runner；Schema/Ledger 收敛到最新，再跑一次无重复约束/表，旧 Agent/Workflow/AssetVersion/TaskRun/Plan 数据不变 |
| M-07 | 两个独立 OS 子进程运行同一 Migration Runner；A 已持锁，PG pg_stat_activity 观察 B 等待 advisory lock 后才释放 A；两进程正常退出，迁移只记录一次 |

旧 Schema fixture 使用原始 SQL/checksum 建立历史基线；被验收的追加、重复、失败及恢复均调用生产 migratePostgres。M-04 wrapper 只注入真实 SQL 错误，不改变原迁移文本或 Runner 提交逻辑。M-05 使用代理，不用 Mock 异常替代断连。

新增 `020_workflow_snapshot_reference_guard.sql`：拒绝单独删除仍有父 Execution 的 Snapshot；父 Execution 已被删除时保留原 FK cascade。专门的回滚 fixture 验证 cascade 未被破坏。没有改写 017/018/019 或清空数据库解决迁移失败；代码回退可保留此附加保护，不提供破坏历史的自动 down migration。

## E. 一致性、查询语义与最小修复

所有 PG 场景保存故障前后真实数据库记录：Execution、Snapshot、Job、Event、NodeRun、Attempt、TaskRun。比较 Snapshot 全行、NodeRun 身份、Compatibility Plan 快照和此前所有 Event，确保已提交历史不变。审计检查无孤儿 Job/无 Snapshot 的本轮新 Execution、Attempt 唯一、成功 Attempt 不可改、跨项目外键拒绝、Snapshot UPDATE/独立 DELETE 拒绝以及 Event UPDATE/DELETE 拒绝。升级前的旧 Execution 不被强制补造新的 Snapshot。

未知结果仍遵守批准领域状态：Execution/TaskRun paused，Job/Attempt outcome_unknown，NodeRun 保留历史 running。仅查询投影新增 executionState、workerActive、recoveryState、recoveryReason；workerActive 表示当前存在有效 Job Lease，不是进程健康探针。未知结果下为 false，reason=UNRESOLVED_DISPATCH。detail 和分页 nodes 均验证，原状态未被改写，也未触发自动重试。

本轮发现并修复：

1. **Pool 断连导致未捕获异常：** 空闲及借出连接的 error 事件原先可能中断应用。统一处理并记录脱敏 code/stage/retryable，不记录 SQL、连接 URL 或参数；已损坏连接由 pg 移除，下次查询新建连接。无 code 的明确断连错误映射 UNAVAILABLE。
2. **迁移错误被 ROLLBACK 断连覆盖：** 保留首个失败原因，回滚/解锁失败不掩盖原始错误。
3. **存储探针失败缓存：** ensureBucket 的 rejected Promise 原先永久留存；失败后清除缓存，后续显式调用能重新探测。
4. **失败轮询无退避：** Worker 错误轮询改为有上限的指数退避，正常调度间隔不变。
5. **未知结果投影易误读：** 增加聚合执行/Lease 的派生诊断字段，保留 NodeRun 原始状态及敏感输出权限。
6. **Snapshot 可被单独删除：** 回滚探针证实旧 Schema 的 UPDATE 保护未覆盖引用中的 DELETE，使用附加迁移 020 修复并验证原 cascade。

早期专项失败如实保留：首次/第二次因 Pool 空闲/借出连接异常失败；随后发现 Docker 自动端口在重启时变化（测试夹具问题），改为显式随机映射；S3 网关最初改变签名 Host，改为原样 HTTP 转发；Snapshot 删除探针失败后追加 020。没有跳过用例或降低数据断言。R1 migration 总数断言仅随新迁移从 19 更新为 20。

## F. 最终验证

生产代码定稿后，R1/R2/R3/全量单元/PostgreSQL 按串行顺序完成连续两轮。随后仅补强 R3 的中断时数据库快照与镜像 ID 导出，并再次连续两轮验证最终专项代码；下表 R3 为这两轮最终结果。28 个子测试加父测试共 29 项，无跳过或放宽断言。

| 命令 | 第一轮 total / pass / fail / skip | 第二轮 total / pass / fail / skip |
|---|---|---|
| `npm run test:p09-b05-r1` | 21 / 21 / 0 / 0 | 21 / 21 / 0 / 0 |
| `npm run test:p09-b05-r2` | 24 / 24 / 0 / 0 | 24 / 24 / 0 / 0 |
| `npm run test:p09-b05-r3` | 29 / 29 / 0 / 0 | 29 / 29 / 0 / 0 |
| `npm test` | 410 / 410 / 0 / 0 | 410 / 410 / 0 / 0 |
| `npm run test:postgres` | 226 / 226 / 0 / 0 | 226 / 226 / 0 / 0 |

Typecheck、Lint、Build、`git diff --check` 均通过；新增脚本语法检查与未跟踪交付文件空白检查通过。生产源码及前端 dist 未包含 R3 测试钩子/入口引用。未增加依赖。

本机日志：`/tmp/forge-r3-{r1,r2,r3,unit,postgres}-round{1,2}.log`；最终专项日志 `/tmp/forge-r3-final-round{1,2}.log`，完整导出 `/tmp/forge-r3-final-round{1,2}.json`。这些是本机临时证据路径，不是仓库依赖；顶部命令可重现。



### 最终运行样本（第二轮）

Run `b939cd1c70e34bbc9f8d725a206956f1`，应用 PID `39354`，PostgreSQL 17.11；下列容器、迁移进程已全部退出/删除，不能将历史 PID 当作当前操作目标。

| 容器 | Loopback 端口 | 本机镜像 ID |
|---|---|---|
| `forge-r3-b939cd1c70e34bbc9f8d725a206956f1-s3` | 59993 | `sha256:b81d16a90ee25bd9511280127ca1471788c6e874cf0f0da759645f46b2dc1d74` |
| `forge-r3-b939cd1c70e34bbc9f8d725a206956f1-pg` | 59991 | `sha256:3540c0362c809df084ffac0ae69fe794515f9de92692f02178bcdce0ef0302ac` |

SQL 故障记录（时间均为 UTC；中断态来自恢复之前的真实 SELECT）：

| 场景 | 故障时间 | Job ID | 中断态 | 恢复 Job / Execution / TaskRun | Fake 调用 |
|---|---|---|---|---|---|
| PG-01 | 2026-11-11T17:42:21.347Z | `4fa6108d-81c9-5886-9dda-1426bf20c989` | Execution/Snapshot/Job/Event = 0/0/0/0 | completed / succeeded / succeeded | 1 |
| PG-02-before | 2026-11-11T17:42:21.507Z | `a490b893-4a51-5b28-9e9c-364d2a966b8b` | Execution/Snapshot/Job/Event = 0/0/0/0 | completed / succeeded / succeeded | 1 |
| PG-02-commit | 2026-11-11T17:42:21.645Z | `f2904175-3ea1-5743-8564-7622379c89a7` | Execution/Snapshot/Job/Event = 1/1/1/1 | completed / succeeded / succeeded | 1 |
| PG-03 | 2026-11-11T17:42:21.789Z | `02d38d12-9593-5e51-85e7-c97847de9f87` | queued / Attempt 无 | completed / succeeded / succeeded | 1 |
| PG-04 | 2026-11-11T17:42:22.079Z | `b8ca57f8-76e1-5072-bf4e-62cc0b4fe6bb` | running / Attempt 无 | completed / succeeded / succeeded | 1 |
| PG-05-before | 2026-11-11T17:42:23.244Z | `4c69a749-1692-576d-8901-e67860c36c83` | running / Attempt running | outcome_unknown / paused / paused | 1 |
| PG-05-commit | 2026-11-11T17:42:24.511Z | `8a2aa510-a45a-5d25-a1bd-bdef87fe6d71` | running / Attempt succeeded | completed / succeeded / succeeded | 1 |
| PG-06-before | 2026-11-11T17:42:25.685Z | `c3b3f47d-894b-5573-b158-f673a62bb114` | running / Attempt succeeded | completed / succeeded / succeeded | 1 |
| PG-06-commit | 2026-11-11T17:42:26.834Z | `dee9f4fa-0907-549d-a3be-5a3cb8e7de26` | completed / Attempt succeeded | completed / succeeded / succeeded | 1 |

迁移并发：OS PID `39621` / `39622`，PG backend `90` / `91`；观测 backend `91` 的 `wait_event=advisory`，随后两进程退出码均 0，Ledger 共 20 条。

Pool 故障期间连续错误均为 UNAVAILABLE，实测相邻错误间隔 `[203, 402]` ms；原应用进程恢复，无应用重启。迁移历史保留样本为 1 条旧 Agent Job、10 条 WorkflowExecution、1 条 AssetVersion，相关 TaskRun/Plan 在故障恢复矩阵中逐行比较。

本轮共有 13 次代理断连（9 个 PG 故障点、4 个迁移点），另有专用 PG/RustFS 容器各一次 stop/start。实际 Fake 入口 10 次，每个 Workflow 节点一次；unknown 节点恢复调用 0。外部 HTTP 尝试 0，未调用真实付费模型。所有本轮资源清理验证通过。

## G. 风险与阶段边界

- **Blocker：** R3 实测范围无阻断项。R4 未执行，B05 整体尚不能关闭。
- **High：** outcome_unknown 人工核查/对账仍无正式恢复 API；真实 Provider 的幂等与外部副作用 exactly-once 未验收，不在本轮保证范围。
- **Medium：** 本轮为单机隔离容器，未覆盖跨机网络分区、主从切换、长时间抖动/黑洞、磁盘损坏或压力容量。Worker 常驻队列探测会持续进行，但每次有界并退避；不是自动重复提交业务事务。不存在运维自动回滚/数据库备份恢复的验收结论。
- **Low：** 专项依赖本机 Docker/镜像、随机端口和容器创建权限；使用本机已安装镜像，报告记录实际版本，未增加应用依赖。默认清理容器，长期证据应显式导出 JSON。

仅 R3；保留已有未提交修改，无真实付费模型调用，无自动提交/合并。R3 完整满足本轮技术验收条件，具备验收后进入 B05-R4 的技术前置条件；当前停止等待验收，未启动 R4。
