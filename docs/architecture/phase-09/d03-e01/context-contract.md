# D03-E01 生产上下文工具契约

Server Tool Registry v1 增加三项工具。每次调用使用服务端授权的 Project、Actor、Task 和 Run。输入对象拒绝额外字段，包括 Project ID。所有版本为正整数，最大值为 PostgreSQL int 上界。标识符至多 160 字符，拒绝空值和首尾空白。

| 工具 | 严格输入 | 输出 |
|---|---|---|
| `production_brief.get` | `{planId, revision}` | Project、Plan、精确 Brief Revision、创作意图、正式结构化字段、素材引用。素材仅提供 Project 和 Material ID，不返回下载凭据。 |
| `production_plan.get` | `{planId, revision}` | Project、Plan 和精确 Plan Revision、对应 Brief Revision、任务的 ID、类型、阶段、说明、依赖与固定 Workflow 引用。依赖摘要给出边数和既有领域校验产生的拓扑顺序。 |
| `production_workflow.list` | `{mode:"catalog", archived, after}` 或 `{mode:"revision", definitionId, revision}` | 目录页或固定版本。返回名称、版本、可选说明、未连接的输入端口、输出类型、活跃或归档历史状态。沿用 D02 目录分页。未存储说明时为 null。 |

Workflow 是可发现的活跃定义或历史引用，图验证字段反映静态目录校验，实际运行能力仍由 Workflow Runtime 决定。历史版本读取使用不可变快照。归档不删除旧引用，也不应作为新任务的候选。目录使用明确的归档过滤，不实施排序推荐。

业务错误包括 `BRIEF_UNCONFIRMED`、`PLAN_UNSUBMITTED`、`NOT_FOUND` 和 `TOOL_INPUT`。不存在、项目不匹配和当前权限不足的资源均隐藏。Draft 内容永远不作为正式版本输出。

## 权限与执行路径

正式 Agent 请求经登录、项目作用域及已有 Agent 执行权限进入 Orchestrator。结构化计划必须经过用户确认，既有持久队列将其交给 ServerAgentRunner。Worker 使用当前成员权限，Registry 再校验 `agent.read` 和相应领域的读取权限，仅向 owner/editor 投影完整详情。这与 Production Plan API 的字段可见性一致。

只要计划包含一个生产上下文工具，所有步骤必须属于这三个只读工具。生成计划和 Worker 分别校验。Canvas Director 保留原工具白名单。确认后 Worker 只使用冻结的参数和依赖顺序，不发起后续模型决策。自由文本仅作为不可信数据存放于结果和现有 Invocation。既有 Agent Task/TaskRun、Job 及 Invocation 记录是此读取路径的审计证据。工具读取不创建生产任务、Workflow Run、资产或业务版本。
