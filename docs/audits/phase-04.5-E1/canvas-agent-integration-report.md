# Canvas → Agent 接线

Canvas UI 仍使用既有 Canvas Facade 的正式关联任务命令。命令从选中且已保存的 CanvasObject 创建任务，Service 将当前 Project ID、CanvasDocument ID、CanvasObject ID、素材 / 资产版本输入以及创建时 canvasSource 快照写入 Task 和 TaskRun 上下文。

Agent UI 展示快照中的来源对象标识。Canvas 对象后续修改或删除不改变历史快照。Agent 成功输出关联正式 Asset / AssetVersion 及 Task / TaskRun 来源；Canvas 写入故障由既有 OperationRecoveryService 续作，不重跑成功 Agent 或重复创建版本。

未修改 Canvas 业务实现；E1 对现有 C1/C3-R1 链路执行真实 Chrome 回归。
