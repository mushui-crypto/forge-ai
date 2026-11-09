# I1 旧业务路径审查

正式 Project/Canvas/Agent/Task/Workflow/Review/Asset/Export 以 Service Graph 为权威源。src/export、src/review 与正式 Hooks 未发现旧 execution Storage 或旧 Agent Hook 调用。useAgentTasks 已在 H1 删除。

I1 实际从 Review 连续进入 Creative、Asset、Workflow、Export 时发现 App 外壳对 creative/workflow 的旧展示加载遗漏，已补充排除。修复后旧 demo/execution/agent/phase04 Key 的 Storage API 监视读写次数为 0。

Dashboard/Community 的 legacy-ui-store 展示仍保留；历史 src/execution 纯函数/Storage 由历史测试与原型工具使用，保持其原有边界。本轮没有扩大清理、迁移、删除旧 Key 或重置正式数据。

D1–H1 历史报告提到的当时共享消费者是阶段快照，不当作当前代码事实；当前扫描以 App 和各正式 UI import/启用条件为准。
