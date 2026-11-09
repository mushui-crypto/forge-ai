# Canvas 来源快照契约对齐报告

`ExecutionContextSnapshot.canvasSource` 与代码一致：可选，类型为 `DeepReadonly<{object: CanvasObject; capturedAt: IsoDate}>`。Task 创建时根据正式来源捕获，Agent 执行路径将其继承到 TaskRun；后续对象修改、删除不改变历史快照。Asset 和 AssetVersion 的 `source` 是来源标识，不是对象快照。缺失快照的历史记录不推测回填。

已同步 08、09、10、11、12。09 的字段定义在上一轮完成；本轮仅改动 08、10、11、12 和本报告。未修改业务代码。

验证：`npm test` 134 通过、0 跳过；`npm run typecheck` 和 `npm run lint` 通过。对照了 09 的字段声明和 `src/infrastructure/repository/domain.ts`、TaskService、AgentService、TaskRepository 的实现；文档新增说明未引入独立 TypeScript 代码块。

后续修复：TaskService 的直接 `startRun` 和 retry 已从 Task 创建快照继承 canvasSource，并由 Repository 校验新 Run 的来源快照；详见 [修复验收报告](../../audits/task-canvas-source-inheritance/acceptance-report.md)。`Task.creationContextSnapshot` 在实现类型上未整体标注 DeepReadonly，但其 canvasSource 为 DeepReadonly，Repository 拒绝更改既有 Task 创建快照。

Canvas C4 技术验收参见 [验收报告](../../audits/phase-04.5-B06-01-R1-Canvas-C4/acceptance-report.md)。Notion 工程架构和产品路线图页面已同步本次结果及直接 startRun 差异。
