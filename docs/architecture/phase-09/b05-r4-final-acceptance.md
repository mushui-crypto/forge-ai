# P09-B05-R4｜性能基线与最终集成验收

日期：2026-11-12。范围仅 R4；不启动 P09-C，不接入 TokenBox/真实 Provider，不修改 Canvas UI 或商业化模块。

## A. 测试环境

- Node.js `v24.18.0`；PostgreSQL `17.11`。
- 每轮使用独立 `forge_r2_<uuid>` 数据库、真实 HTTP API、真实 PostgreSQL、独立 OS Worker 子进程和 R1 Fake Executor。
- Fake Executor 固定 `5ms` 延迟；Worker 最大 4 个进程，每个 Scheduler concurrency=2；R4 专项超时上限 900 秒。
- 测试只使用隔离测试用户/项目；出站 HTTP/Provider 调用计数为 `0`。
- 性能指标通过 `performance.now()`、PG 查询、`ps` RSS 和 Node `monitorEventLoopDelay` 采样；P50/P95 为每场景三轮中的单轮样本，吞吐量按实际完成 Job/秒计算。
- 最终专项导出：`/tmp/forge-r4-evidence-final.json`；日志：`/tmp/forge-r4-evidence-final.log`。临时数据库、Worker 和 HTTP Server 均已清理。

## B. 负载结果

L1–L6 每项连续执行三轮；规模按验收矩阵执行，不代表生产容量目标。下表为第一轮样本，完整三轮在 JSON 导出中。

| 场景 | Workflow | Worker | DAG | 创建 P50/P95 ms | 查询 P50/P95 ms | 完成耗时 ms | 吞吐 Job/s | Worker RSS 峰值 KB |
|---|---:|---:|---|---:|---:|---:|---:|---:|
| L1 | 1 | 1 | serial | 91.7 / 91.7 | 3.7 / 3.7 | 82 | 12.2 | 121712 |
| L2 | 10 | 1 | serial | 43.6 / 51.0 | 3.2 / 4.5 | 660 | 15.2 | 105408 |
| L3 | 50 | 2 | serial | 42.9 / 73.4 | 3.3 / 5.2 | 887 | 56.4 | 88528 |
| L4 | 100 | 4 | serial | 42.0 / 68.9 | 3.3 / 26.7 | 686 | 145.8 | 84176 |
| L5 | 50 | 2 | diamond | 39.2 / 50.6 | 3.5 / 5.9 | 3266 | 15.3 | 149712 |
| L6 | 100 | 4 | diamond | 65.7 / 129.5 | 6.0 / 13.1 | 2779 | 36.0 | 105072 |

三轮均 `errors=0`、`unknown=0`，每个场景所有 Workflow 成功。Diamond 比串行耗时更高，原因是固定 5ms 节点和依赖检查带来的真实调度/事务开销；这些数字是本机基线，不是 SLA。

## C. 稳定性与资源

受控持续负载运行 `60.49` 秒，完成 `106` 个 Workflow，吞吐 `105.1` Job/min。队列清空，Worker 重启 0 次；结束后继续检查，数据库无 queued/running Job。

Worker 结束前 RSS 为 `[80720, 83040, 81328, 73392]` KB。Node 事件循环延迟 P50/P95 为 `10.27/12.65` ms。PG 活跃连接采样最高 3；未观察到连接泄漏、卡住 Execution 或未回收的队列积压。一次负载轮次的 RSS 上升不作为泄漏结论，需结合重复运行与 GC/长期监控。

## D. 并发正确性

真实数据库审计结果：孤儿 Job `0`，无 Snapshot 的 Execution `0`，成功 Attempt 缺输出 `0`，非 succeeded Execution `0`。所有 Execution、Job、Snapshot、TaskRun、NodeRun、Attempt 关系和跨项目外键均通过；每个成功 Attempt 唯一，Fencing Token 为正数。

每轮结束后查询真实 NodeRun/Attempt；R4 没有发现重复最终提交、重复成功 Attempt 或状态分裂。R2 的 `outcome_unknown` 不在本轮合法成功路径中被自动重放。

## E. Migration 020

在本轮隔离数据库中确认 `020_workflow_snapshot_reference_guard.sql` 已应用。被 Execution 引用的 Snapshot 单独删除被拒绝并保持原行；R3 已验证删除父 Execution 时的合法级联语义、历史 NodeRun 查询和旧数据保留，本轮回归未改变这些结果。没有制定新的生产数据保留期限。

## F. 回归结果

R4 最终专项连续两轮通过；最终集成回归按 R1→R2→R3→R4→全量单元→PostgreSQL 串行执行两轮：

| 命令 | 第一轮 | 第二轮 |
|---|---:|---:|
| `npm run test:p09-b05-r1` | 21/21 | 21/21 |
| `npm run test:p09-b05-r2` | 24/24 | 24/24 |
| `npm run test:p09-b05-r3` | 29/29 | 29/29 |
| `npm run test:p09-b05-r4` | 1/1（内部 L1–L6 各三轮） | 1/1（内部 L1–L6 各三轮） |
| `npm test` | 410/410 | 410/410 |
| `npm run test:postgres` | 226/226 | 226/226 |

所有失败/跳过均为 0。Typecheck、Lint、Build、`git diff --check` 均通过；生产 dist 未包含 R4 测试入口。首次 R4 失败是持续负载夹具未启动 Worker，已修正并保留诊断；最终两轮无失败。

## G. 最终验收矩阵

| 阶段 | 状态 | 证据 |
|---|---|---|
| B01 Contract / Registry / DAG | Passed | `p09-b01-contract.test.mjs` 与 PostgreSQL 回归 |
| B02 Persistence / Queue / Recovery | Passed | `p09-b02-persistence.test.mjs`、R2/R3/R4 一致性审计 |
| B03 Execution API / Authorization | Passed | `p09-b03-execution-api.test.mjs`、R1 HTTP 回归 |
| B04 Scheduler / Executor / NodeRun | Passed | `p09-b04-scheduler.test.mjs`、R1/R2/R4 |
| B05-R1 HTTP 闭环 | Passed | 21/21，两轮 |
| B05-R2 多 Worker / 崩溃 | Passed | 24/24，两轮 |
| B05-R3 基础设施 / 迁移 | Passed | 29/29，两轮 |
| B05-R4 性能 / 稳定性 | Passed | L1–L6 各三轮、60 秒持续负载、两轮最终专项 |

“Passed”只表示本轮列明的测试覆盖；真实 AI 节点、外部 Provider exactly-once、生产 HA 和正式 SLA 仍是 Not Verified。

## H. P09-B 能力边界

已具备：Server Workflow Definition、Execution API、PostgreSQL Job Queue、Scheduler、Fake Executor、DAG 并发、NodeRun 持久化、多 Worker Lease/Fencing、崩溃与基础设施恢复、HTTP 状态查询。

尚未具备：真实 AI Workflow Node Executor、完整 Canvas 可视化编排接线、真实 Provider 副作用对账、`outcome_unknown` 人工工作台、生产级 HA、正式容量规划和 SLA。

## I. 风险与结论

- **Blocker：** R4 范围无阻断项。
- **High：** 真实 Provider 副作用 exactly-once、unknown 人工对账和生产 HA/SLA 尚未验证。
- **Medium：** 本机基线不等于生产容量；未覆盖跨机网络分区、磁盘灾难、长时间压力和主从切换。
- **Low：** 专项依赖本机 Docker/PG 测试集群与隔离资源，证据路径为本机临时文件。

结论：**P09-B 的 B01–B05 验收范围已完成并具备作为 P09-C 稳定开发底座的技术条件；P09-B 是否正式关闭仍需产品/验收确认。** 本轮 R4 完成后停止，不启动 P09-C，不提交或合并代码。
