# CanvasObject 删除规则

| 关联任务状态 | 删除 | 结果 |
| --- | --- | --- |
| 无 Task / 无 Run | 允许 | 删除 CanvasObject；正式 Asset、Material、Journal 不变 |
| Run pending（排队） | 禁止 | `DEPENDENCY_INVALID`，提示先结束或取消任务 |
| Run running | 禁止 | 同上 |
| Run awaiting_approval | 禁止 | 同上 |
| 所有关联 Run succeeded | 允许 | Task / Run / 来源快照保留 |
| 所有关联 Run failed | 允许 | Task / Run / 来源快照保留 |
| 所有关联 Run cancelled | 允许 | Task / Run / 来源快照保留 |
| 一个对象关联多个 Task | 任一 Run 未终结即禁止 | 全部终结后允许 |
| 无 Run 的 Task | 仅其 Plan 已取消时允许 | draft / awaiting_confirmation / confirmed 均视为仍可继续的任务，不允许删除 |

删除时从其它 CanvasObject 的活动 `references[].objectId` 中去掉已删对象 ID，保留其它实体及其历史 `source.canvasObjectId`。删除和画布收据在现有 Canvas Repository 事务里提交。删除不会删 Asset/Version/Material/Task/TaskRun/Journal。

删除后刷新只读取正式 Document，已删对象不会由 Task 或 Operation Journal 重新构造。恢复器允许历史 Task source 缺少实时 CanvasObject；生成结果若需要摆放位置，则使用 Task 创建快照，不重建原对象。
