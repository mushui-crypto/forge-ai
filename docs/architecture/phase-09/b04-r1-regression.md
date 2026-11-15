# P09-B04-R1｜全量回归诊断与修复

日期：2026-11-11。范围仅限测试失败诊断和相关测试隔离，不改 B04 Scheduler/Executor、身份安全策略或 Workflow 状态语义。

## 失败现象与根因

**身份限流 429 偶发变 200。** `p085-c1-identity.test.mjs` 的启动清理会删除 `127.0.0.1` IP 级限流行；同一 PostgreSQL 测试库并行运行的其他身份测试，其成功登录也会删除同一 IP 行。若清理发生在 C1 连续错误登录之后，锁定记录消失，随后正确密码返回 200。单文件运行稳定 429；C1+C2 并行初始组合复现竞态。限流中间件及目标路由正确，B04 没有修改 Router/Session/Middleware。属于测试隔离缺陷，不是认证业务缺陷。

**Storage 资源出现 503/连接拒绝。** P08.5-E 为验证对象删除故障恢复，会 stop/up 全局 RustFS 容器。并行 PG 测试文件仍访问同一 `127.0.0.1:9000`，收到 503；另一次两个完整 PG 命令同时执行，因固定端口占用导致 RustFS 重启失败。单文件串行可通过。Health endpoint 也可能早于 S3 API 可用。属于测试资源共享/并行隔离缺陷；单测未发现 Asset、Material、AssetVersion 引用数据错误。当前 B04 Snapshot 与 NodeRun 未新增对旧存储素材的删除引用路径。

## 最小修改

- `scripts/p085-c1-identity.test.mjs`：该测试 HTTP socket 使用隔离的 loopback 地址 `127.0.0.2`，清理只针对该地址的 IP keys 与自身 email key；其他文件的成功登录无法清除此测试的 IP 锁定。
- `scripts/p085-e-storage.test.mjs`：只有显式单文件运行并设置 `P085_E_ISOLATED=1` 时，才执行 stop/up 容器故障注入；全量并行回归保留正常 S3/PG 业务覆盖，但不再关闭共享 RustFS。故障注入后使用 S3 `HeadBucket` 探针确认服务 ready。

故障注入专项命令：`P085_E_ISOLATED=1 node --experimental-strip-types --test scripts/p085-e-storage.test.mjs`，通过 1/1。常规单文件命令也通过。没有跳过测试，没有降低数据完整性或限流断言。

## 是否由 B04 引入

否。身份限流和 RustFS 全局服务隔离缺陷位于既有 P08.5 集成测试。B04 只扩展 npm 测试集合，因此将已有竞态更频繁地暴露出来；本轮无 B04 产品代码修改。

## 验证结果

- 身份限流单文件：通过；C1 与 C2 同进程并行调度：2/2 通过。
- Storage 单文件：通过；包含隔离容器 outage/restart 的显式测试：1/1 通过。
- B04 PostgreSQL/Fake 专项：47/47 通过。
- 全量 `npm run test:postgres` 第 1 轮：205/205，通过，0 skipped。
- 全量 `npm run test:postgres` 第 2 轮：205/205，通过，0 skipped。
- 全量 `npm test` 第 1 轮：389/389，通过，0 skipped。
- 全量 `npm test` 第 2 轮：389/389，通过，0 skipped。
- `npm run typecheck`、`npm run lint`、`npm run build`、`git diff --check`：通过。

最初两轮并行启动的全量命令有一次 RustFS 固定端口冲突；该失败本身验证了共享容器竞态。最终按用户要求串行执行的两轮均通过。

## 遗留风险

P08.5-E 的容器 outage 注入只能独立运行；若未来需要与整个 suite 并行执行该故障注入，应改为专用容器/端口或隔离服务实例。当前两轮全量测试串行通过，不代表多份完整 PG suite 可并行共享单个 RustFS。

**P09-B04 完整验收：满足本轮代码与测试验收条件。** 无付费 Provider；生产 Registry 仍不可执行。B04-R1 完成后停止，不进入 B05。
