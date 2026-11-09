# 旧 Agent / Task 业务路径退役

## 已退役

- 删除 src/agent/mock.ts 及其 `forge-agent-tasks-v1` Agent Task 读写入口。
- Creative Workspace 不再调用 useAgentTasks；改由正式 Hook 和 Service Graph 管理任务。
- Dashboard 最近任务、Context 任务快照改读 TaskService。
- src/execution/view.ts 的旧投影类型移至纯类型模块，不再依赖 Agent Mock 实现。
- 真实 Chrome 对 Creative 页面安装 Storage API 监视器；执行创建、确认、运行、刷新和恢复后，未读取或写入 `forge-agent-tasks-v1` / `forge-execution-v1`。

## 明确保留的阶段外路径

`forge-execution-v1` 和 useAgentTasks 仍供 Workflow Studio、Asset Review、Export Center 的旧 Workflow / Review / Export 交互使用。用户本阶段明确将这三个页面排除在 E1 外，因此没有删除该共享存储或其中 Workflow 代码。扫描确认 Agent 核心页面、Dashboard、Context 不再启用旧 Hook。不能据此宣称全仓库旧 Task 投影已经完全不存在。

没有迁移或双写旧 Agent 假任务。
