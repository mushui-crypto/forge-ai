# P09-B05-R1｜真实 HTTP 端到端闭环验收

日期：2026-11-12。状态：R1 实测通过，待产品验收；B05 整体仍未完成。范围仅 B05-R1：HTTP API → 独立 Workflow Worker → Fake Executor → PostgreSQL → HTTP Query。无浏览器、TokenBox 或真实模型调用；没有执行 R2/R3/R4。

## 1. 启动与环境拓扑

```bash
npm run test:p09-b05-r1
```

入口为 `scripts/p09-b05-r1-http-e2e.test.mjs`。它读取显式 `DATABASE_URL_TEST`，否则用 `node:util.parseEnv` 读取 `.env.postgres` 中的同名字段；不调用 `process.loadEnvFile`，不读取应用 `.env`，不修改父进程的 `process.env`。只允许本地 `127.0.0.1/localhost:54330/forge_ai_test` 测试集群，拒绝开发库端口、远端或其他库名。缺少配置直接失败，不能以 skipped 通过验收。

测试集群可通过既有 `npm run db:test:up` 启动；入口连接失败时会调用该命令，并有界检查 `SELECT 1`。Docker 和现有 `.env.postgres` 是前置条件；凭据不打印、不新增到仓库。测试连接用户需具备本地测试集群的 CREATE DATABASE 权限。

拓扑：

```text
node:test 父进程（HTTP 客户端、fixture、SQL 断言）
  ├─ HTTP API 子进程：127.0.0.1:随机端口 → createForgeApi → 正式 Router
  ├─ Workflow Worker 子进程：startWorkerLoop → WorkflowScheduler
  └─ 默认生产 Registry API 子进程：随机端口、无 Fake 注入
       ↓ 各自独立 PG Pool
  本轮专用 forge_r1_<随机 UUID> 数据库（19 个既有 migrations）
```

HTTP 与 Worker PID 相互独立，也不同于父测试进程。HTTP 使用实际 TCP socket、JSON、Cookie Session、Origin、CSRF 和 Idempotency-Key。注册与项目创建也通过 HTTP；额外成员、固定 AssetVersion 与 v2 Definition 用受控 Repository/SQL fixture 写入临时数据库。v2 Definition 的公共写入 API 不属于本轮；所有 Execution 创建、取消及对外查询均经过真实 HTTP，测试父进程没有调用 Scheduler/Execution Service 执行任务。

## 2. HTTP Server 与 Worker 启动

两个子进程均由 `scripts/lib/p09-b05-r1-process.mjs` 启动，要求 `NODE_ENV=test`、`FORGE_R1_TEST=1`、IPC 连接和测试初始化消息。子进程环境仅传入 PATH、这两个测试开关及 NODE_NO_WARNINGS；数据库 URL 通过 IPC 传递，不出现在命令行。

- **HTTP：** Node `createServer` + 既有 `createForgeApi/createApiHandler/createBusinessApiHandler`。监听 `127.0.0.1:0`，先连通数据库，再通过 IPC 返回端口；父进程请求 `/api/v1/health` 验证真实服务就绪。
- **Worker：** 既有 `WorkflowScheduler` + 从生产入口提取的 `startWorkerLoop`。轮询 20 ms、节点 concurrency=2、Lease=5 s、heartbeat=50 ms；数据库连通后发送 ready。正式 `server/src/index.ts` 复用同一轮询模块，生产仍为原 API 进程内 Worker、默认轮询 500 ms。没有第二套调度器、Job 表或执行状态机。
- **等待：** HTTP/检查点轮询默认 15 s，HTTP 请求 5 s timeout；单套测试上限 180 s。20 ms 轮询间隔不是成功条件。超时输出本轮 Job、NodeRun、Attempt、Lease/Fencing、Worker PID/状态/近期日志；没有固定长 sleep 等成功。
- **退出：** SIGTERM 先 stop/abort 并等待 Worker idle，再关闭 HTTP/PG Pool。正常退出必须 code=0，并报告零出站 HTTP。8 s 未退出才对本轮子进程强制终止，并使测试失败。父进程断开 IPC 也触发清理。

## 3. Fake 注入与生产隔离

`scripts/lib/p09-b05-r1-fixture.mjs` 显式构造 `test.r1.step@1` Registry，包装既有 `createFakeExecutor`，通过 `NodeExecutorRegistry` 注入真实 Scheduler。支持固定 JSON 输出、串行传值、可控延迟、确定失败、AbortSignal 和 IPC 调用计数。每个 fake.start/end 带 executionId、NodeRun、输入、fencing token 与 active 数量。

API 的 Registry 经 `createForgeApi` 显式参数传入；Router 和 business handler 在 `environment !== test` 时拒绝该注入。没有替换全局 Registry 单例。测试工厂拒绝非 test 环境，子进程入口在生产环境直接拒绝启动。

默认 Registry API 使用相同 Session/HTTP 链路且不传测试 Registry（本地认证配置仍为 test，不能冒称正式生产部署验收）。内置 9 个节点仍 `executable=false`、`availability=unsupported`、`executorId=null`。实际 HTTP 验证 `asset.text@1` 创建返回 `503 UNSUPPORTED_NODE_CAPABILITY`、不产生 Execution；URL 查询参数无法开启 Fake，额外 body 选择字段被 `400 INVALID_REQUEST` 拒绝。

子进程不挂载 `/api/ai`、不启动 Agent runner、不读取生产凭据；出站 `fetch` 在各自进程内禁止并计数，全部为 0。API 构造的既有 Agent service 没有被调度。数据库 `server_agent_jobs` 为 0。测试模块只由 scripts 入口加载，生产入口没有导入 scripts fixture，前端构建产物另作检查。

## 4. PostgreSQL 隔离与清理

只在显式测试集群创建 `forge_r1_<32 位随机 hex>` 数据库。成功 CREATE 后才设置 ownership 标记，清理前再次校验精确数据库名。执行已有 001–019 migration，不修改 migration、不修改开发库、localStorage 或旧数据。

所有本轮 HTTP 用户、Session、项目、AssetVersion、Definition、Execution、Job、NodeRun、Attempt、审计日志都在该数据库。清理先停止自己启动的进程、关闭 Pool，再 DROP 自己创建的数据库，并查询 `pg_database` 确认已删除；不停止/删除共享 PostgreSQL 或 RustFS 容器，不扫描删除其他临时库。异常退出导致无法清理时测试失败，不扩大清理范围。

`npm test`/`test:postgres` 中原有 P08.5/B01–B04 测试仍使用其既有测试 fixture 与 RustFS；本轮没有改变这些套件的数据清理规则。

## 5. 场景与断言

| 要求 | HTTP/数据库/Worker 实测断言 | 状态 |
|---|---|---|
| R1-01 | 独立 DB、用户、项目、随机端口、独立 API/Worker PID、ready/health 探针、清理 | Passed |
| R1-02 | 202 响应含 Execution/Job/TaskRun ID、revision、pending、createdAt、pollUrl；Session/项目权限/Revision/Graph/Registry/AssetVersion 校验 | Passed |
| R1-02 原子性 | Execution/Snapshot/Job/Task/Plan/Run/queued event 的 xmin 相同且关联一致；测试 enqueue trigger 拒绝时八张相关表计数不变 | Passed |
| R1-03 | Worker 自动 claim、非空有效 Lease、fencing=1、真实 Attempt、NodeRun/Execution/TaskRun/Job 一致；创建后改 Definition 不改变旧快照输出 | Passed |
| R1-04 单节点 | A 输出 A；1 个成功 NodeRun、1 个实际 Attempt、1 次 Job claim | Passed |
| R1-04 串行 | A→B→C，输入分别 `{}`、`{in:['A']}`、`{in:['AB']}`，输出 A/AB/ABC；下游 started_at 不早于上游 completed_at | Passed |
| R1-04 并行 | A→B/C→D，B/C 的 Attempt 时间重叠；D 等两者提交；三个同时 ready 节点也最多运行两个；无重复 NodeRun/Attempt | Passed |
| R1-04 边 | data 传值并 gate；dependency 仅 gate、输入空；reference 下游可在上游未完成时完成 | Passed |
| R1-05 | 真实 HTTP detail/nodes/logs 与 PG 状态/数量一致，成功端口输出可查询，事件顺序及安全字段正确 | Passed |
| R1-06 | 确定失败阻止下游；排队取消无 claim/实际 Attempt；运行取消返回 202+cancelRequested，保留已完成节点并停止新节点 | Passed |
| R1-07 | 未登录 401、缺 CSRF 403；Owner/Editor 可创建，Admin/Viewer 404；Editor 不可取消 Owner 的执行，可取消自己的执行 | Passed |
| R1-07 隔离 | 同一 Owner 属于两个项目仍不能跨项目查 Execution/NodeRun/log；跨项目 AssetVersion 和 latest 均 422；合法固定版本进入快照/Executor | Passed |
| R1-08 | 显式测试注入与进程隔离、默认生产 Registry 关闭、请求参数不能选择 Fake、无 Provider HTTP | Passed |
| R1-09 | 独立一条命令、就绪探针、有界轮询、诊断、真实退出码、可靠清理与两轮全量回归 | Passed |
| R1-10 | 本报告及四份架构跟踪文档同步，未把 R2/R3/R4 标记通过 | Passed |

仅单元/Service 测试不能替代这些 HTTP 断言。排队取消时兼容领域 NodeRun 的 `attempts=1` 不是实际 dispatch；实际 `workflow_node_attempts` 行数=0，Job attempt/fencing=0。

## 6. 执行与查询证据

专项通过运行样本（清理前通过 SQL 与 HTTP 验证，测试数据库已删除，以下 ID 仅作为本轮日志证据）：

- 单节点 Execution `96ce611a-af58-5a63-8307-552c62e27944`，Job `abcd255a-a997-5923-8fad-d0e5c824382d`，TaskRun `349e189a-9d4a-5328-b8cf-4534e46560cd`；七类创建记录事务 xmin=`48371`。
- 串行 Execution `fbb7797c-2307-5165-a67c-7cb306b25c86`；HTTP NodeRun A/B/C 都为 succeeded；C 的 `outputs={"text":"ABC"}`；日志 9 条，由 queued/claimed、3 次 dispatch、3 次 succeeded、completed 组成（API 倒序查询）。
- 终态：Execution/TaskRun 为 succeeded，Job 为 completed；失败均 failed，取消均 cancelled。终态 Job Lease 清空，成功 Attempt 的 fencing 与 Job 一致。
- 本轮临时数据库 `forge_r1_e280609367ea45babf7b3b278b5770cf` 清理后查询不存在，子进程全部正常退出。

修复的查询缺口：B04 已把输出保存到 Attempt，但 HTTP NodeRun 仅返回空 outputRefs。现在 `/executions/:id/nodes` 对 Owner/Editor 增加 `outputs`，只投影同项目、同 Execution、同 NodeRun/attempt 的成功提交并通过敏感值检查；未成功为 null。Admin/Viewer 保持原摘要，无 outputs/Definition/Context。复用既有权限矩阵，没有扩大角色权限，没有把假输出伪造为 AssetVersion。

## 7. 验证结果

首轮专项 19 passed / 2 failed / 0 skipped（包含失败父测试）：生产启动拒绝用例错误使用 URL.pathname，工作区路径空格变成 `%20`，导致 MODULE_NOT_FOUND。改为 `fileURLToPath` 后专项 **21 passed / 0 failed / 0 skipped**；20 个子场景加 1 个父测试。该失败没有被忽略或改成 skip。

全量初始验证：第 1 轮 `npm test` 410 passed / 0 failed / 0 skipped，`test:postgres` 226 passed / 0 failed / 0 skipped；第 2 轮 `npm test` 408 passed / 2 failed / 0 skipped（包含失败父测试），`test:postgres` 226 passed / 0 failed / 0 skipped。失败位于既有 B04 reference 用例，不在新 R1 专项。

原因：reference 不构成依赖，B 可以在 A 的 begin 事务提交前启动，A 此时合法状态为 pending。旧测试只等 B 被调用，却要求 A 必为 running，还依赖 150 ms 延迟窗口。现在用可控 Promise 阻塞 A 到断言完成，要求 B 在 A 未完成（pending/running）时已经被调用且没有收到 reference 值，finally 释放并 drain。没有修改 Scheduler、依赖语义或权限，也没有删去/跳过断言。B04 单独回归 47 passed / 0 failed / 0 skipped。

修正后从头连续执行两轮全量回归，结果记录如下（计数含父测试）。全量命令串行执行，避免原有共享 RustFS 故障测试资源竞争；不执行 R2/R3/R4 或新的故障恢复/压力测试。

| 命令 | 第 1 轮 passed/failed/skipped | 第 2 轮 passed/failed/skipped |
|---|---|---|
| `npm test` | 410 / 0 / 0 | 410 / 0 / 0 |
| `npm run test:postgres` | 226 / 0 / 0 | 226 / 0 / 0 |

`npm run typecheck`、`npm run lint`、`npm run build` 已通过；`git diff --check` 及新增 R1 源文件空白检查通过。构建完成后扫描 `dist/`，无测试 launcher、Fake type/registry 或 `FORGE_R1_TEST` 标识；未向生产入口添加测试路由。

## 8. 未解决问题与下一步边界

R1 只验收真实 HTTP + 独立 Worker + Fake/PG 闭环。多 Worker OS 进程竞争、Worker crash/kill 恢复、PG 网络断连、迁移中断与完整升级矩阵、压力/容量指标、RustFS 故障矩阵、真实 Provider、Retry Lineage、Condition 与人工恢复 API 均没有因此获得验收。

生产节点继续关闭；JSON Fake 输出不是生成 AssetVersion 或真实模型能力。前端和公共 v2 Definition writer 没有改动。R1 通过不能关闭整个 P09-B05/P09-B。R1 范围无未解决阻塞项，技术上具备进入 B05-R2 的条件，但需本轮验收确认；本轮完成后停止。
