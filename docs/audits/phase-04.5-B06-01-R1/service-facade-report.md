# Service Facade 进度

`src/app/service-access/facades.ts` 增加了 Project 上下文更新、Canvas 创建文本/删除/变更/资产关联、Asset 素材及版本操作、Agent 意图与执行、Task 计划/执行控制、Workflow 定义与运行、Review 审批操作。它们调用现有 B04 Service，未实现真实 AI。

Workflow Repository/Service 新增按项目列出 Definition / Execution；ReviewService 暴露已有 Repository 列表查询。查询按 projectId 作用域并分页。Facade 中部分方法目前返回领域对象，页面用到时还需完善 ViewModel 和表单 Adapter；不能将其当作所有页面已经接入的证据。

Canvas 创建对象同键相同输入的重放已修复；不同输入被拒绝。同一浏览器刷新后的重放通过 Chrome 测试。
