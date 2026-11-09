# E1 实施报告

## 结果

Agent / Task 核心 UI 已接入正式 Service Graph：UI → Service Access / Facade → AgentService / TaskService → Repository。Agent 输出继续调用既有 Mock Adapter、AssetService 和 OperationRecoveryService；本阶段没有新增模型 API。

## 实际修改

- src/agent/useFormalAgentTasks.ts：正式任务读取、提交、恢复、执行、取消和运行控制。
- src/agent/AgentWorkspace.tsx：正式 Task/Plan/TaskRun 展示、执行确认、取消、暂停/恢复、失败重试、历史与产物。
- src/App.tsx：Creative Workspace、Dashboard 最近任务和 Context 快照面板改接正式 Task；旧 Agent Mock Hook 不在这些页面启用。
- src/services/agent/agent-service.ts：重入执行时保留已完成步骤，继续处理中步骤，避免刷新重放时重复执行。
- src/services/task/task-service.ts：TaskRun 汇总步骤输出的 artifactRefs，供正式 UI 展示结果。
- src/agent/useAgentTasks.ts、src/execution/legacy-task-view.ts：隔离旧 Workflow 页面投影类型和 Agent Mock。
- 删除 src/agent/mock.ts；重写 scripts/agent-mock.test.mjs 为正式 Service 生命周期测试；新增 scripts/e1-agent-service.test.mjs。
- 新增 scripts/e1-agent-browser.mjs；更新 scripts/agent-browser.mjs，保留 npm 入口并运行正式 Agent 与 Canvas Agent 浏览器回归。
- package.json 增加 test:browser:e1。

## 核心行为

- 计划确认经 TaskService 命令完成；未确认计划没有 TaskRun。
- 确认执行后创建正式 TaskRun。
- 失败保留历史 Run；重试生成新 Run。
- 加载当前项目时分页读取待恢复操作；running Run 使用相同 Run 编号和稳定执行键恢复。
- 正式资产版本 ID 作为 TaskRun artifactRef；Asset source 保留 Task / TaskRun / Canvas 来源关系。
- 重复提交通过幂等键收敛；真实 Chrome 的双标签相同命令只产生一个 Task。
- canvasSource 展示冻结快照，不从当前 CanvasObject 重建历史来源。

## 设计与体验

保留 Industrial Creative 页面结构和视觉令牌，仅替换旧业务状态来源及状态展示。计划、Mock 提示、运行历史、错误和恢复状态清晰区分；没有把 Mock 结果描述为真实 AI 输出。

## 验证

详见 browser-test-results.md 与 regression-report.md。
