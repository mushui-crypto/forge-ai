# E1 遗留事项

1. `forge-execution-v1` 仍用于 Workflow Studio、Asset Review、Export Center 的未接线交互；这些页面明确不属于 E1。其旧 Task 投影不能被表述为已在全仓库清除。
2. 本阶段未把旧 Workflow 执行 UI 改接 WorkflowService，也未修改 Review / Export 页面。
3. 现有 TokenBox 实验性模型控件不是本次正式 Task Mock 执行流的一部分；本阶段未新增或改变真实模型 API 行为。
4. 真实浏览器验证覆盖正式 Agent、刷新续跑、Canvas 故障恢复、项目隔离和双标签幂等；没有声称完成所有浏览器 / 所有浏览器引擎的兼容性验证。

当前 E1 授权范围内没有未通过的自动化、类型、Lint、构建或 Chrome 项目。
