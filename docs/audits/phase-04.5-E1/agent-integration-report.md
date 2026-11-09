# Agent UI 接线

Creative Workspace 通过正式 Service Access 读取当前 Project 的 TaskRecord，并以 AgentService 提交意图和执行计划。计划、执行步骤、Run 状态、历史日志、错误、TaskRun artifactRefs 和 canvasSource 均来自领域记录。

Dashboard 最近任务和 Context 快照也读取正式 TaskService。UI 没有导入 Repository 或 IndexedDB。

页面保留本地 Mock Runtime 提示；Mock 任务不调用模型 API。原来依赖 src/agent/mock.ts 的任务模型已删除。已有 TokenBox 实验区仍是项目原有独立能力，不属于本阶段新接入的执行器，也未加入 E1 正式 Mock Task 生命周期。
