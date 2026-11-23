# 修订与执行合同

项目路径为 `/api/v1/projects/:projectId/tasks/:taskId`。现有详情 GET 返回 Plan Detail。新增 POST `/revise` 接受 `expectedRevision, goal, steps`，POST `/validate` 接受 `expectedRevision`，返回 `revision, validatedAt`。确认沿用 POST `/confirm` 并明确提供 `expectedRevision`。写操作沿用会话、CSRF、项目执行权限与 Idempotency-Key。

任务原始 intent 和创建时上下文保留。修订详情沿用 `ServerPlanDetail`，包含新 `planRevision`、`review.parentRevision`、`actorId`、`validatedAt`、goal 和步骤。每次正式保存以 INSERT 写下一版本。旧详情保留，验证仅更新当前版本的验证时间。编辑和确认共享项目内 Task 行锁，在锁内检查 head、状态和回执。不同请求竞争同一版本只允许一个更新，原确认请求重放返回同一个 Run 和 Job。验证成功与失败均不派发模型。

编辑提交检查 2–6 步、前置依赖、工具参数与有效资源，Workflow 仅允许 revision 模式。资源预检调用同一 Tool Registry 的只读子集，使用实际用户与项目作用域。验证时再次检查，确认时重新检查权限和引用。已经进入执行的 Task 拒绝修订。原先捕获的通用 Task Context Snapshot 继续随 Run 携带，编辑器只允许改当前工具实际读取的制作上下文引用。任务目标保存在 Run Detail，描述、预期产物说明和完成标准属于人工审阅信息，执行约束体现为选中的工具、参数、引用与步骤依赖。

确认在一个事务中写 Plan head、Run Snapshot、Run Detail、Job 和回执。head revision 因状态转换递增，`confirmation.planRevision` 指向原待确认版本。Runner 读取已复制详情，核对确认 revision、验证状态和允许的固定工具组合。现有纯制作上下文分支按依赖选择就绪步骤，工具参数直接取该快照。Tool Invocation 记录实际参数、stepIndex、planRevision 和结果。若确认后引用失效，Registry 在执行时按现有机制失败。旧无修订元数据的 Run 走既有流程。
