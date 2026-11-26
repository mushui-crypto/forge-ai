# ADR PP-05：统一 Production Task Attempt 锚点

**状态：已采纳** · **日期：2026-11-26**

## 决策

演进 `production_task_executions`，以 `(project_id, task_run_id)` 标识所有 Production Task Attempt。`execution_id` 和 Workflow Revision 字段仅对 Workflow Attempt 必需；增加 `run_kind` 区分 `agent` 与 `workflow`。保留旧表名、Workflow 引用及其项目范围外键，`production_batch_items` 同时保留 Workflow execution 引用并新增 Task Run 引用。

## 依据

代码核对发现该表在 026 迁移中以 `(project_id, execution_id)` 为主键，并强制要求 Workflow Execution 和 Workflow Revision。生产任务执行历史、依赖与阻塞投影、批次 Item、结果候选、成果选择、任务移除保护和 D03-B/C/D 测试直接依赖这些关系；`production_batch_items` 与 `production_task_selection_items` 另有指向 `(project_id, execution_id)` 的外键。PP-04 Agent Attempt 则仅从 `agent_run_details.payload.director.productionTask` 推导。

受影响面可以通过可空 Workflow 引用和 `task_run_id` 主键兼容演进，无需复制一套执行记录或调度器。因此不增加平行 Attempt 表。旧 Workflow 行保持 `run_kind='workflow'`，新 Agent 行由现有 Agent Task Run 作为执行事实锚点。查询统一从此关联表枚举 Attempt，再按 `run_kind` 投影 Workflow 或 Agent Job 状态；历史 Workflow 输出与人工确认表保留原样。

## 兼容和回滚

迁移只放宽 Workflow 专属列并新增关联，不改写既有 Attempt、Invocation、Trace、Asset 或结果。旧 API 字段继续由 Workflow 投影提供。回滚前必须先停止新 Agent Attempt 派发并导出/处置 Agent 关联行；不得直接删除包含新运行事实的记录。数据库备份及反向迁移演练属于 PP-11 发布门禁。

## 后续约束

Attempt 是统一执行事实；Agent Runner 与 Workflow Runtime 仍是各自执行器。成果进入通用输出引用和追加式审查合同，旧 Workflow selection 作为兼容历史导入，不作为新的 Agent 结果存储。
