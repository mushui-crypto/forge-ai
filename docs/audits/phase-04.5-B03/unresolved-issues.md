# B03 遗留问题与 B04 边界

## 尚未实现

1. **Service 层尚未建立/接入。** ProjectService、CanvasService、AssetService、TaskService、AgentService、WorkflowService 和 ReviewService 尚未统一调用这些 Repository；旧 UI 继续使用原有状态和 localStorage 读取路径。
2. **OperationRecoveryService 尚未实现。** 尚无统一 `recover/abort` 服务、恢复回执、失败定性和多仓储重放流程。OperationJournal `advance` 只保存阶段并检查权威收据，不能将多 Store 当作跨事务原子提交。
3. **项目创建的多步协调待 B04。** 项目聚合、全局目录和 Journal 跨不同记录提交；B03 Repository 提供各自可验证提交入口，不负责崩溃恢复编排。服务级 `list/get` 过滤未完成创建也尚未接入。
4. **资产素材 Pin 与 AssetVersion 的跨域闭环待 B04。** B03 校验 Pin/素材引用和 AssetVersion 收据，但自动协调 “journal → pin → 资产+版本+收据 → 完成” 及中断恢复未实现。
5. **Task、Workflow、Review 跨仓库同步待 B04。** Definition/Execution 与 TaskRun 的关联可由已准备操作分步保存，但没有执行启动、状态同步、审核打开/批准、资产输出的恢复协调 Service。
6. **旧数据读取兼容与迁移未启用。** 不读取/转换旧业务实体，不清除旧 Key，不切换数据权威来源；需要后续明确迁移备份、校验和回滚策略。
7. **构建告警已消除但入口余量有限。** 当前入口 JS 467.28 kB，距 500 kB 为 32.72 kB；后续新增依赖应继续监测。

## 冻结契约与本阶段文案的处理

本报告遵循冻结的 OperationJournalRepository `prepare/get/findByKey/listPending/advance` 与独立 OperationRecoveryService 契约。B03 输入文本中出现的 `markFailed/recordRecovery` 不等于已交付的冻结接口；B03 未擅自扩展为另一套状态机或伪造恢复能力。

## 数据与行为安全结论

本阶段未改写旧 localStorage 或旧业务存储读取路径、未迁移用户数据、未连接真实 API。v2→v3 浏览器测试只对临时隔离数据库执行。Repository 无正确 Guard/项目锁上下文、无对应 ID 注册记录、收据或 Journal 不匹配时拒绝写入。旧页面尚未迁移到新 Guard 是已知边界，不应误报为旧模块已经受新 Guard 保护。

B03 完成后停止；不启动 B04，等待用户验收。
