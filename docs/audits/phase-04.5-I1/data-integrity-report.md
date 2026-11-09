# 跨域数据一致性

两项目使用 ProjectService 正式创建，ID 不依赖名称。两项目各有独立 Task/TaskRun、CanvasDocument/Object、Asset/Version、WorkflowExecution/NodeRun、Review/Action、Export/File。

独立 Agent Mock 成功 Run 不关联 Workflow；输出 AssetVersion 的 source.taskId/taskRunId 指向原任务。Canvas 结果通过 CanvasService 创建，保存正式素材和 Asset/Version 引用，source 指向同一 Task/Run。

独立审核使用指向该资产版本的新审核 TaskRun；成功生成 Run 不被重新推进到 awaiting_approval。批准追加新不可变版本；再次审批返回同一 Version/Action；最早版本逐字段保持一致。

复杂链路使用三个依赖节点，未满足前置条件时拒绝推进。等待审核同步 TaskRun awaiting_approval；批准后显式推进后继节点，两者 succeeded；驳回同步 cancelled；修改进入 needs_revision，并追加节点尝试而非覆盖旧 NodeRun。

导出固定指定版本。两项目 original/ZIP、审核批准的最终版本分别交付；manifest 每个路径存在、字节大小及 SHA-256 与快照相同。双向跨项目 Canvas/Task/Workflow/Review/Asset/Export 六类 ID 查询全部拒绝。

证据：e2e-final-evidence.json 的 simple、complex、decisions、isolation、retry 与 final。历史来源删除后 Task/Run/Asset/Export 仍可读取，不重建 CanvasObject。Canvas 来源任务的不可变 canvasSource 另由既有 Canvas Chrome 和自动化回归验证。
