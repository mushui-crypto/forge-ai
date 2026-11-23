# G02-B1 实现摘要

在正式任务详情接入创建任务、读取或生成计划、执行前修订、独立验证、指定版本确认、执行状态和实际调用。项目管理提供现有任务记录区的入口。界面应用 impeccable 的产品工作台规则，复用 Button、项目布局、状态反馈和 Industrial Creative 焦点颜色。真实模型规划入口沿用现有 TokenBox，新增明确标注的模拟规划入口可零费用验收。

实际支持制作 Brief、制作 Plan 和 Workflow 的指定版本读取。目标、步骤名称、步骤描述、预期产物说明、完成标准可修订并保存在执行所用的 Plan 快照。工具、参数中的上下文引用及依赖是可验证的实际约束。通用自然语言约束与产物类型没有可执行合同，首版以只读和结构化读取结果为固定边界。描述性字段用于人工评审，服务端做形状与长度校验。工具不会被要求解释这些文字或生成额外产物。

| 位置 | 职责 |
| --- | --- |
| `server/src/modules/agent-runtime/plan-review.ts` | 可执行工具边界、参数与依赖校验、既有 Registry 只读预检 |
| `orchestrator.ts`、`business-router.ts` | 新增 revise/validate，复用 confirm，锁与回执 |
| `runner.ts` | 核对明确确认的修订，沿用既有固定选步，调用证据携带 revision |
| `src/agent/plan-review-contract.ts` | 安全子集和编辑读侧合同 |
| `src/server-mode/TaskPlanReview.tsx` | 现有任务内的编辑和实际参数展示 |
| `scripts/g02-b-plan-review*.mjs` | 一次性 PostgreSQL fixture、真实 HTTP/Runner 和 Chrome 验收 |

无数据库迁移。未修订的正式计划沿用原有确认与执行选择。Director、Workflow 引擎与 Trace Viewer 未扩展。
