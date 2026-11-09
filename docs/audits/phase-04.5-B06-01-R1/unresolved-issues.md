# 未完成事项

1. 旧业务层未移除：App、Canvas、Agent Hook 和 Phase04 仍读取和写入旧 localStorage。旧存储、Mock 状态、业务类型及其调用方均未全部删除。
2. 现有页面没有接入 Project、Canvas、Asset、Agent、Task、Workflow、Review Facade；跨页面正式数据源尚未统一。不能声称页面刷新后通过新 Service 恢复。
3. 需将 Canvas 缩放、平移、选中等 UI 状态与 Service 持久化对象拆分，并在不重写视觉交互的前提下实现可靠的异步保存、冲突及恢复反馈。
4. Facade 仍需页面级 Adapter、状态管理和重复提交保护；完整 SoulPact UI 流程、Review 版本输出及 Ashfall UI 隔离未在真实浏览器验收。
5. 已打开的旧版本标签可继续运行旧 JS；新版本无法凭空拦截它。切换时需明确处理旧标签退出或拒绝切换，不能仅靠提示宣称运行时保护。
6. 完成切换前不能删除仍被 UI 和现有测试引用的旧模块，也不能把当前结果作为 R1 通过。
