# P09-B05｜Workflow Runtime Integration & Recovery Acceptance

日期：2026-11-11（历史基线）；2026-11-12 补充 B05-R1/R2/R3。未调用真实 Provider。本报告记录已执行证据及未完成项，不把缺少的覆盖宣称为通过。

## 2026-11-12｜B05-R3 验收增量

[基础设施故障与迁移恢复报告](b05-r3-infrastructure-recovery.md)记录专用 PostgreSQL/RustFS 容器、真实 TCP 断连与 COMMIT 确认丢失、连接池恢复、S3-01–04、M-01–07 迁移矩阵以及查询投影诊断。新增独立命令 `npm run test:p09-b05-r3`；最终回归结果见该报告。

R3 修复 Pool 断连事件处理、失败轮询退避、迁移首因保留、Bucket Probe 失败缓存与 unknown 查询诊断。附加迁移 020 阻止单独删除仍被 Execution 引用的 Snapshot，并保留原父记录 cascade；017/018/019 未改写。下方早期“缺 PG 断连/迁移中断”属于历史范围，R3 的具体实测范围以新报告为准；跨机 HA、磁盘灾难恢复与压力容量仍未验证。

R4 未执行，不能把本轮结果当作 B05/P09-B 整体关闭依据。本轮完成后停止等待验收。

## 2026-11-12｜B05-R2 验收增量

[多 Worker 并发与崩溃恢复报告](b05-r2-multi-worker-recovery.md)提供独立命令 `npm run test:p09-b05-r2`，24 项实测通过：五轮双 OS 进程 Claim 竞争、正常续租、自然 Lease 过期接管、36 次旧 Worker 写入拒绝、C1–C8、两种 diamond 恢复边界、三轮 HTTP 取消竞争和 SIGTERM drain。每次专项包含 13 次受控 SIGKILL，调用证据持久化到本轮独有数据库，资源已清理。

安全检查点 C1/C2/C6/C7 可完成；C3/C4/C5 及带未决 dispatch 的 C8 恢复为 paused/outcome_unknown 并阻断重放。成功历史不重复执行，取消意图不丢失。未知结果的恢复处理不冒称新的执行 Claim，不宣称外部副作用 exactly-once。生产 Registry 仍关闭，零真实 Provider 调用。

**R1/R2 已完成本轮实测；B05 整体仍未通过。** R3/R4 未执行；PG 网络故障、迁移中断/升级矩阵、压力与容量等仍需后续验收。下方早期报告的“缺独立进程竞争/崩溃验证”属于历史状态，已由 R2 补齐，不能继续作为当前 R2 缺口。

## 2026-11-12｜B05-R1 验收增量

真实 HTTP → 独立 Workflow Worker → Fake Executor → PostgreSQL → HTTP 查询闭环已通过专项验收。详见 [B05-R1 HTTP E2E](b05-r1-http-e2e.md)：`npm run test:p09-b05-r1`，21 passed / 0 failed / 0 skipped。真实 Session/权限、原子创建、单节点/串行/并行/依赖边、失败/取消、固定 AssetVersion、项目与生产 Registry 隔离均有 HTTP/PG/子进程证据。输出查询补齐为 Owner/Editor 的成功 Attempt 安全投影，Admin/Viewer 仍无敏感输出。

修正既有 B04 reference 测试时序竞态后，连续两轮全量回归：`npm test` 均 410 passed / 0 failed / 0 skipped；`npm run test:postgres` 均 226 passed / 0 failed / 0 skipped。Typecheck、Lint、Build、diff check 通过。初始专项与全量失败、原因和修正均保留在 R1 报告中。

**R1 阶段结论：R1 已通过；B05 整体仍未通过。** R1 当轮未执行 R2/R3/R4；R2 最新结果见上方增量，不能据此关闭 B05 或 P09-B。以下 2026-11-11 的未覆盖说明保留为历史基线，其中“缺少 HTTP E2E/Worker 子进程 harness”已由 R1 解决；Worker 崩溃/多进程竞争已由 R2 补齐；PG 故障、迁移恢复与压力等未验证项仍开放。

## 执行前审查

可复用真实 PG fixture、API service/router、`WorkflowScheduler.runOnce()`、Fake Executor、`WorkflowPersistence` 与 B04 47 项 PG 测试。Migration runner 使用 advisory lock、逐文件事务和 SHA-256 checksum；B02 覆盖重复应用和迁移事务失败回滚。RustFS 共用固定 localhost:9000，仅 `P085_E_ISOLATED=1` 的 P08.5-E 故障测试可停服。

目前没有独立 PostgreSQL 故障注入入口，也没有 Worker 子进程/Fake Executor IPC harness。多个 Scheduler 实例可竞争真实数据库 Job，但属于同进程对象。日志为安全 Job event 和 API request JSON；没有 Workflow 指标端点或 load harness。

## A. 执行闭环

B04 PostgreSQL 测试通过 `WorkflowExecutionApi.create()`、真实 Repository/PG、Job claim、Scheduler、Fake Executor 和查询 Service 覆盖单节点、串行、diamond 并行、多上游、data 传值、dependency 排序、reference 排除、失败、取消和结果查询。

**限制：** 这是 API Service 集成，不是 HTTP socket E2E；没有新增 API→HTTP→Worker 端到端用例，也未复用 production composition root（生产 Registry 仍关闭）。

## B. 并发

B04 两个独立 Scheduler 实例竞争真实 PG Job，验证单一 claim、fencing 递增、旧 owner 被拒、Lease 过期接管、已完成节点不重放、checkpoint 输出复用。并行节点 attempt 唯一。**没有独立 OS 进程验证**，也没有不同 Job 压力或延迟数据。

## C. 故障恢复

已有 PG transaction trigger 模拟 Execution commit 失败并验证原子回滚；未知结果进入 outcome_unknown 且不重放。claim 前数据库不可用不调用 Executor；dispatch 前 lease 过期安全重排，dispatch 后 crash 封锁重放。B02 覆盖 migration 重放、事务回滚和 checksum 保护。RustFS outage/restart 经显式隔离故障测试通过，重启后验证 S3 Bucket。

未验证 PG 服务真实断连与恢复、claim/renew 网络切断、finalization 进程退出、OS worker kill、空库/既有库完整升级、migration 进程中断后重启，以及 RustFS 缺桶/对象读写错误矩阵。

安全恢复分类：未持久化 dispatch 的检查点可重试；确定执行失败不自动重试；dispatch 或提交结果未知时进入 outcome_unknown，不自动重放。

## D. 安全

复用 B03 权限测试（Owner/Editor/Admin/Viewer、取消范围、跨项目 Execution/NodeRun/log、固定 AssetVersion）；B02/B04 覆盖 snapshot hash/不可变、append-only event、attempt 历史保护、敏感 payload 拒绝与安全错误投影。未调用真实 Provider。

## E. 性能

没有执行 B05 压力测试。本报告不提供吞吐、P50/P95、连接池峰值或生产容量承诺。

## F. 验证

B04 专项基线：47/47（本轮未单独重跑，包含在两轮全量套件中）。

- 全量 `npm test` 第 1 轮：389/389，0 skipped。
- 全量 `npm run test:postgres` 第 1 轮：205/205，0 skipped。
- 全量 `npm test` 第 2 轮：389/389，0 skipped。
- 全量 `npm run test:postgres` 第 2 轮：205/205，0 skipped。
- `npm run typecheck`、`npm run lint`、`npm run build`、`git diff --check`：通过。

测试使用隔离 PG 测试库和本地 RustFS，无付费调用。全量通过不能替代本报告列出的缺失验收场景。

## G. 遗留风险

- **Blocker（2026-11-12 R3 更新）：** R1/R2/R3 已补齐各自专项证据；PG 断连与 017–020 migration 中断恢复已实测。R4、压力容量及生产 HA/灾难恢复未验收，B05 整体仍不能关闭。
- **High：** 缺 B05 压测和性能数据；缺 Workflow metrics/运维面板。
- **Medium：** RustFS 目前验证隔离停服恢复，未覆盖 Bucket 丢失及对象读写错误全矩阵。
- **Low：** Worker 单进程部署边界仍需运维确认。

**结论：P09-B05 未满足完整验收条件，P09-B 不应据此关闭。** 已通过项引用 B02/B04/R1/R2 的各自证据；未执行项目没有算作通过。

R2 最终回归：R1 两轮均 21/21，R2 最终版本两轮均 24/24，单元两轮均 410/410，PostgreSQL 两轮均 226/226；各轮失败/跳过均 0。Typecheck、Lint、Build 与 diff check 通过。R2 无阻断项，具备验收后进入 R3 的技术条件；当前停止，未执行 R3/R4。

R3 最终结论：专项两轮均 29/29，R1 两轮均 21/21、R2 均 24/24、全量单元均 410/410、PostgreSQL 均 226/226；各轮失败/跳过均 0。Typecheck/Lint/Build/diff check 通过，专用资源清理完成。R3 无阻断项，具备验收后进入 R4 的技术前置条件；当前停止等待验收，R4 未执行，B05 整体未关闭。

## 2026-11-12｜B05-R4 最终性能与集成增量

详见 [R4 最终验收报告](b05-r4-final-acceptance.md)。L1–L6 按 1/10/50/100 串行与 50/100 Diamond、1/2/4 Worker 各完成三轮；60 秒受控持续负载两轮均清空队列，最终 R4 专项两轮通过。B01–B05 的已列测试范围均有证据；真实 AI 节点、Provider exactly-once、生产 HA 和正式 SLA 仍未验证。

R4 不启动 P09-C，不把本机性能基线当作生产容量或 SLA。P09-B 具备作为 P09-C 稳定开发底座的技术条件，正式关闭等待验收确认。
