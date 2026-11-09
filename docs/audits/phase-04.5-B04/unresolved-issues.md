# B04 遗留问题与阶段边界

## 需要后续处理

1. **Project 归档方法冲突。** B04 清单提及 `archiveProject`，但冻结 Project 契约无 archive 字段或状态转换；实现未添加字段/软删除/归档逻辑。需先修订并批准契约，不能在 Service 层私造状态。
2. **旧 UI 未接入。** `src/App.tsx`、画布、Asset、Task/Agent 和 Phase 04 页面没有改用 Service Graph；各旧页面仍用原存储。此次不读写或迁移旧 localStorage。
3. **Mock Runtime 限制。** Agent 只使用 Mock Adapter；没有真实 LLM/图像/视频模型、模型用量、服务端执行或异步作业调度。Workflow 执行由显式 Service 命令推进，不是后台 Worker。真实 Chrome 验收通过显式 Service 命令推进审核后的剩余 TaskStep 并结束 TaskRun。
4. **数据恢复可用性。** Journal 可协调当前浏览器 IndexedDB 内的跨事务中断，但 B04 不提供数据库被清除后的备份导入，也不承诺浏览器逐出/跨设备数据永存。
5. **未知命令的人工处理。** 未登记的 operationName、收据冲突或不一致记录会停在恢复状态；没有用户可操作的人工修复 UI。服务不会静默删除/回滚已有输出。

## B05/B06 前置工作

- 未来页面接入按项目 → Canvas → Asset → Agent → Workflow/Review 分段，将读写入口切换到 Service，并保持现有 Industrial Creative 视觉和高级 Workflow 编辑能力；每步提供隔离测试及回退检查。
- 在任何旧数据切换前，须按冻结兼容策略生成完整旧 Key 快照、校验、ID 映射、未知记录清单和回滚流程；本轮没有执行迁移。
- 后续页面/Runtime 接入需在审核结果后调用现有 TaskStep/`finishRun` 服务，并提供继续、失败与恢复的用户操作反馈；本轮 Chrome 测试以显式 Mock Service 命令验证该闭环。
- 按交付阶段要求继续测试独立浏览器、配额/逐出、备份恢复，以及人工恢复入口。

这些是 B04 的明确边界；本轮没有启动后续阶段。
