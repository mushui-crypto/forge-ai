# P09-B04｜Workflow Scheduler & Node Execution Foundation

日期：2026-11-11。范围：Server Workflow Job、DAG 调度和测试专用 Fake Executor。没有真实 Provider 调用；生产 Registry 仍全部不可执行；Condition 仍禁用。

## A. Scheduler

`WorkflowScheduler` 接入现有 API 进程内 Worker pump，与 Agent runner 并行轮询各自领域队列。Workflow Job 一对一关联 WorkflowExecution；Job 内以拓扑依赖推进节点，concurrency 可配置（默认 4，上限 64）。data 与 dependency 形成 gate，只有 data 传递端口值，reference 不调度、不扩展 scope。condition 明确拒绝。

复用 B02 lease、SKIP LOCKED 和 fencing token。事务只用于检查点及状态提交，Executor 在事务外执行。开始节点前检查项目权限、当前 fencing、NodeRun pending 状态和已完成依赖。

## B. Executor

`NodeExecutor` 固定节点类型、node schema、manifest digest、executor ID/version 和输入输出端口 schema。Registry 精确匹配，不做 latest fallback；输入输出均校验。Fake 支持固定输出、延迟、错误、取消和调用计数，仅测试显式注入。

## C. 状态与恢复

既有 NodeRun 状态持久化；Execution 与 TaskRun 同步，所有节点成功才完成。失败停止新节点并取消待运行节点；取消用 AbortSignal 中止活动 Fake，成功历史保留。Job 与 Execution 终态一致且不复活。

新增 append-only attempt 表，保存 executor binding/version、输入输出、attempt、时间、错误分类和 fencing token。执行器在事务外运行；完成时短事务校验 lease/fence 并原子提交 attempt/NodeRun/Execution/TaskRun/event。安全检查点可恢复且不重复成功节点。有未决 dispatch 或提交结果未知则转 paused/outcome_unknown，禁止自动重放。

## D. Migration

追加 `019_workflow_node_attempts.sql`，未修改 017/018 和历史记录。Execution Snapshot 固定 scope、目标节点及 executor 版本。取消通过已有 B03 持久取消请求和安全检查点处理。

## E. Compatibility Plan

新 Task 使用空步骤 `Workflow Compatibility Plan`，Task.source 关联 Execution，TaskRun 日志标记来源。它不是 Agent 规划，不创建 Agent Job、不进入 Agent Worker、不调用 LLM、不参与 DAG。历史记录不变。非 Agent TaskRun 强制 planId/planSnapshot 是后续技术债。

## F. 测试与限制

B04 专项 `scripts/p09-b04-scheduler.test.mjs`：47/47 PostgreSQL/Fake 场景通过。包含串行、diamond 并行、data/dependency/reference、schema、版本、取消失败、双 Worker、lease/fencing、恢复、事务失败及 outcome_unknown。

正式 Registry 仍不可执行。当前 B03 创建 API 尚未开放 v2 创建入口；v2 fixture 走受控 Repository 测试路径。Fake 输出仅 JSON，不写 AssetVersion。Worker 为单进程；无 outcome_unknown 人工恢复 API。尚未实现 Retry Lineage、真实 Provider、Condition、Review/Export 与 Local/Server parity。B05 前应确定 unknown 人工检查与审计语义及部署容量。本阶段不声称上述能力已实现。

项目检查结果见最终报告；B04 后停止，不自动进入 B05。
