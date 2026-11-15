# P09-B02｜Persistence & Queue 实施记录

日期：2026-11-11。状态：已实现并在本地 PostgreSQL 验证。范围限于持久化和队列原语；没有开放 Workflow Execution 公共 API、调度器、DAG 执行器或模型调用。

## 实际修改文件

- 新增：`server/src/modules/workflow-runtime/persistence.ts`、`server/src/modules/worker/lease.ts`、`server/src/persistence/migrations/017_workflow_persistence.sql`、`scripts/p09-b02-persistence.test.mjs`。
- 修改：`src/infrastructure/repository/workflow-graph.ts`、`src/infrastructure/repository/workflow-repository.ts`、`server/src/persistence/domain-repositories.ts`、`server/src/persistence/postgres.ts`、`server/src/modules/server-mode/service.ts`、`server/src/api/business-router.ts`、`server/src/modules/agent-runtime/job-queue.ts`、`server/src/modules/agent-runtime/runner.ts`。
- 同步文档：本记录，以及 `execution-design.md`、`server-api-gap.md`、`implementation-plan.md`、`acceptance-matrix.md`、`risks-and-decisions.md`、`README.md`。

## 交付

- Migration `017_workflow_persistence.sql` 追加 Workflow execution snapshot、独立 `server_workflow_jobs`、append-only job events，并为既有 `server_agent_jobs` 增加 fencing token。未改写历史 migration。Snapshot 与 job 均以 project/execution 外键约束隔离；snapshot UPDATE 和 event UPDATE/DELETE 被触发器拒绝。
- `WorkflowPersistence.createExecutionJob` 在一个 PG transaction 中验证 active owner/editor、按 `(project, actor, idempotencyKey)` 串行化并检查 request hash，然后保存既有 `WorkflowExecution`、规范化 snapshot、独立 Workflow job 和 queued event。相同请求重放返回原 execution/job；同 key 异请求冲突。新增持久化不使用 Agent job 表冒充 Workflow job。
- Snapshot 保留 Definition 与 context 的不可变 execution 副本；额外存 schema version、源 Definition schema、revision、规范化图、Registry versions 与固定 AssetVersion refs。稳定 key 排序后 SHA-256 校验 execution 身份、Definition、context 和 payload；读取时重验 hash。Canvas layout/viewport 不写入 execution snapshot。
- Worker queue 共用 `worker/lease.ts` 的 claim/renew primitive，使用 `FOR UPDATE SKIP LOCKED`。Agent 原队列亦接入该 primitive，并在 claim 增加 fencing token；heartbeat、当前 lease 检查及终结写入校验 owner/token/有效期，旧 worker 不能覆盖新 owner。
- Workflow recovery 安全重排尚未标记 dispatch 的过期 lease；先写 dispatch intent 的任务若 lease 过期则转 `outcome_unknown`，不得自动重放。此处仅落地边界原语，尚无任何外部执行器调用它。
- Definition PG 写入在 row lock 内应用共享 writer-version guard；Local repository 在写事务内应用同一 guard。当前 writer 仅写 v1；v2/未知版本拒绝写入，避免旧编辑器覆盖新 schema。Server Mode service 也拒绝非 v1 输入，HTTP 映射为 409。
- 不存储凭据；snapshot/request payload 会拒绝敏感字段、Bearer/API key 样式值以及不支持对象。job error 仅存脱敏/截断后的安全摘要。

## 验证

命令及结果：

- `node --experimental-strip-types --test scripts/p09-b02-persistence.test.mjs`：38/38 通过；覆盖版本 guard、迁移重复执行、事务原子性/回滚、并发幂等、跨项目隔离、snapshot 固定版本及完整性、不可变触发器、敏感值拒绝、并发 claim、lease/fencing、恢复、outcome_unknown、审批等待及终态队列。
- `npm test`：299/299 通过。
- `npm run test:postgres`：21/21 通过（完整既有 PostgreSQL/RustFS 集成套件）。首次在 RustFS 未运行时失败；启动测试存储服务后通过。
- `npm run typecheck`、`npm run lint`、`npm run build`、`git diff --check`：通过。

B02 测试脚本使用 `.env.postgres` 中的 `DATABASE_URL_TEST`；没有配置时 PG 测试会 skip。当前测试对 Migration 017 重复运行，并在保留既有迁移/数据的测试数据库上升级；未专门模拟空库全部迁移、迁移中途断连/失败恢复或 PostgreSQL 网络故障。竞争 claim、过期 lease 重领和事务插入失败回滚覆盖了并发、worker 重启恢复及状态提交失败的主要安全边界；没有开展多机压力/负载测试。测试使用本地 PostgreSQL 与 RustFS，不触发真实 Provider。

## B03 入口与未完成边界

**B03 可以开始接 Execution API，前提是 API 负责解析并授权请求、从仓储读取指定 Definition revision、计算有效 scope/inputs，并将经过校验的 Execution 交给 `createExecutionJob`；API 必须保持项目隔离、幂等键与 hash 语义。** 当前 B02 persistence primitive 本身只接受已构造的 `WorkflowExecution`，不代表 route/API 已存在或已经可以端到端执行。

执行节点调度、node executor registry、TaskRun/Execution 状态推进、pause/cancel、审批决策同步、Provider/Tool 副作用、结果资产提交、分页状态/日志 API，以及多进程部署与监控均不在 B02。未知 schema 的兼容读取仍需后续版本化 reader；本轮只保证 v1 writer 不破坏新版本数据。

## Migration/回滚

迁移为 additive，未删除或转换旧数据。部署代码回退时保留新增表和行；不提供自动 down migration，避免删除 execution/job 历史。若需清除测试环境，须明确选定测试 DB 后再做人工数据清理。现有本地 `.env.postgres` 是被 git 忽略的开发配置，不纳入提交。
