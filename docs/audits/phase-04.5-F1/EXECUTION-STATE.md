# P04.5-F1 执行状态

更新时间：2026-11-09

## 当前状态

**F1 实施与技术验收已完成，等待用户验收。** Review 页面全面接线与 Export 页面接线未启动；没有进入 G1。

## 实施前差异清单

| 模块 | 审查结论 | F1 处理 |
|---|---|---|
| WorkflowService / Repository | 已有正式 Definition revision、Execution、NodeRun、Journal 和恢复能力；节点依赖校验需要服务端补齐 | 保留 Service/Repository，补齐依赖校验及执行状态同步 |
| TaskService | 已支持 TaskRun/步骤/审批状态；Workflow 持锁推进时缺少安全的同锁读取入口 | 增加内部 `getRunWithContext` 并用于 Workflow 状态推进，避免同项目 Web Lock 重入等待 |
| ReviewService | 已支持正式 ReviewRecord 和决策；Workflow 执行页未调用 | 接入必要的打开/决定命令，页面展示正式审核队列 |
| Service Facade | Workflow 与 Review 命令已存在，TaskRun 查询、计划更新、步骤和结束命令不完整 | 补齐 UI 所需 Task Facade 能力，不暴露 Repository |
| Workflow 页面 | 原 Phase04 页面直接使用 `forge-phase04-v1`、本地 tick 和旧 WorkflowRun | 新页面改用 Service Facade，定义与执行分开展示 |
| 跨项目模板 | 没有领域层共享定义规则 | 页面通过源项目读取、目标项目正式创建实现复制，使用新的正式 ID |
| 执行协调 | 没有后台 Worker；执行必须显式推进 | 所有推进使用明确的受控操作，不伪装后台自动运行 |
| 旧模块消费者 | Phase04 页面独占旧 Workflow UI；旧 Execution Domain/Storage 仍被 Review、Export 和 Agent 非本阶段页面使用 | 删除旧 Workflow 页面和专属 artwork；保留共享模块及 Review/Export 现有路径 |

## 子阶段状态

- F1-01 Workflow 页面 Service 接线：完成。
- F1-02 Definition 查询、创建、编辑、复制：完成；不新增冻结契约外的版本机制。
- F1-03 WorkflowExecution、NodeRun、依赖和终态同步：完成。
- F1-04 TaskRun 与 ReviewService 协作：完成；等待、批准、要求修改、驳回均有正式记录。
- F1-05 Journal 恢复、幂等、锁竞争和 revision 冲突：完成；由显式操作和现有恢复 Service 承担。
- F1-06 Workflow 专属旧业务路径退役：完成。
- F1-07 视觉与交互验收：完成；保留现有 Industrial Creative 样式，Chrome 窄屏检查通过。

## 验收记录

- `npm test`：156 项通过，0 失败。
- `npm run test`：156 项通过，0 失败。
- `npm run typecheck`：通过。
- `npm run lint`：通过。
- `npm run build`：通过；主 JS 473.88 kB，低于 500 kB 告警线。
- `npm run test:browser:f1`：独立临时 Chrome Profile 通过；包括 Definition CRUD/跨项目复制、依赖执行、审核等待刷新恢复、批准、要求修改、驳回、失败重试、重复启动幂等、双标签 revision 冲突、项目隔离和旧 Workflow Key 监控。
- `npm run test:browser:e1`：独立 Chrome 回归通过；Agent/TaskRun、输出来源、刷新恢复、项目隔离、旧 Agent/Task Storage 退役、双标签幂等。
- 截图位于本目录：`workflow-definitions.png`、`workflow-definition-edited.png`、`workflow-execution-review-wait.png`、`workflow-approval-refresh-restored.png`、`workflow-review-approved.png`、`workflow-refresh-restored.png`、`workflow-narrow-approval.png`。

## 本次额外发现并修复

Workflow 节点完成或失败时，WorkflowService 在持有项目 Web Lock 的情况下调用了会重新申请同一项目锁的 `TaskService.getRun`，造成真实浏览器中锁等待。新增同锁上下文读取，防止重入等待；已有 lock manager 语义与冻结契约未改变。
