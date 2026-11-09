# 跨模块依赖

- Project：使用 ProjectProvider 的项目 ID，不按项目名称映射。
- Agent：正式 AgentService、TaskService 和 TaskRun；Mock 输出清楚标识，保留来源对象及输出资产版本。
- Asset：通过 AssetService 和 MaterialRef 保存、读取；未修改资产页面。现有资产页面仍读旧资产，正式资产尚不能在那里展示。
- Workflow / Review：Canvas 页面没有直接读取或修改其旧业务状态；共享旧模块因其他页面调用保留。
- Export：App 的旧导出演示只读取旧 Asset / Version 列表，没有读 Canvas 对象格式；未修改导出页面或宣称真实导出。

Agent / Workflow 服务级真实 Chrome 回归、Project 页面 Chrome 回归及原有自动化测试通过；不表示所有旧页面已经完成正式服务接线。
