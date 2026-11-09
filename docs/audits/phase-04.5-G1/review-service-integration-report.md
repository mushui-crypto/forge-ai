# Review Service 接线

- 数据链路：`ReviewWorkspace → Service Access / Facade → ReviewService → ReviewRepository`。
- TaskRun、WorkflowExecution、NodeRun、Asset 和素材信息通过对应 Service 查询；页面没有 Repository 或 IndexedDB 导入。
- 列表读取所有游标页，按创建时间倒序，再按 ReviewRecord 正式状态筛选。
- 详情读取正式 ReviewRecord 与不可变 ApprovalAction，并以 TaskRun 执行时快照呈现项目、资产和 `canvasSource`。
- Project ID 来自 ProjectProvider，并作为所有查询和命令参数；项目切换时组件 key 和效果依赖触发重新加载。
- Review Facade 的 `details` 直接返回 ReviewService 权威详情，避免旧 ViewModel 丢失 action、目标 ID 和关联 ID。
- 创建任务、决策、恢复均由服务负责校验、锁、Journal、收据和幂等；UI 不伪造成功状态。
