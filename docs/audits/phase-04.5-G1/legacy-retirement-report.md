# Review 旧业务路径退役

- Review 路由不再调用旧 `useAgentTasks`；该 Hook 仍只由阶段外 Export 使用。
- Review 列表、状态与决策不再读写旧 `forge-execution-v1` 或 Review 模拟数组。
- 独立 Chrome Profile 注入 localStorage API 监视；过滤 `review|approval|execution` 关键字后没有匹配读写。
- 代码检索确认 `src/review` 不导入旧 Agent / Execution / Storage 模块。
- `src/execution/storage.ts` 和旧 Execution 共享类型保留，Export 仍有消费者。本阶段没有删除 Export 所需共享逻辑，也未清除旧 Key 或迁移旧数据。
