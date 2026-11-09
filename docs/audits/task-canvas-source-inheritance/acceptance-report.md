# TaskRun Canvas 来源快照修复验收

TaskService 直接启动和 retry 现在从同项目 Task 的创建快照深拷贝 canvasSource；调用者提供的同名值不覆盖来源。历史 Task 不含快照时，Run 保持缺失，不推测历史。Repository 对新 Run 校验与 Task 的来源快照一致，对已存在 Run 继续执行不可变校验；已有历史 Run 不作迁移。

自动化测试覆盖直接启动、对象后续修改、调用方提供伪造快照、幂等重放、失败重试、持久化重新读取及无快照任务；既有测试覆盖任务快照不可变和来源删除。全套 `npm test` 136 项通过、0 跳过；typecheck 和 lint 通过；production build 通过，最大 JS chunk 490.88 kB。首次 lint 因未使用的解构变量失败，调整后重新通过 lint、typecheck 与 11 项专项测试。浏览器测试本轮未运行。

未接入 Asset 页面，未迁移历史数据。历史 Task 没有快照时不能恢复未记录的来源内容。
