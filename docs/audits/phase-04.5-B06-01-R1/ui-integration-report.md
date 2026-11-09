# 页面接入现状

| 页面 | 实际数据源 | 新 Service 接入 |
|---|---|---|
| Project / Context | App 的 Data state 和旧 localStorage | 未接入 |
| Canvas | CanvasWorkspace 内部对象 state 和旧 Canvas Key | 未接入 |
| Asset / Version | App 的本地数组 | 未接入 |
| Agent / Task | useAgentTasks、execution storage | 未接入 |
| Workflow | Phase04 Store 与 execution storage | 未接入 |
| Review / Export | App 本地状态、Phase04 模拟状态 | 未接入；正式 Export Service 尚不存在 |

所有现有 UI 文件和视觉交互仍保留。Provider 和 Facade 已可供页面后续接线，但没有调用就不能视为已接入。项目改名目前不在冻结 ProjectService 方法中；若要支持改名需明确领域命令及实现。
