# G1 执行状态

更新时间：2026-11-09

## 阶段状态

**G1 已完成当前授权范围内的实施和验收，等待用户验收。** 未启动 H1，未调用 Notion。

## 子阶段

- G1-01 Review 页面 Service 接线：完成。Review 页面通过 Service Access / Facade 读取正式 ReviewRecord 和详情，UI 不访问 Repository 或 IndexedDB。
- G1-02 列表与详情：完成。支持当前项目分页列表、状态筛选、Task / TaskRun、Workflow / Node、Asset / AssetVersion、任务意图和 `canvasSource` 来源快照展示；已删除目标资产显示历史状态。
- G1-03 审核决策：完成。Approve、Reject、Request Changes 使用 ReviewService；决策理由与不可变 ApprovalAction 持久化。重复命令按幂等规则返回原操作或冲突。
- G1-04 TaskRun / Workflow 联动：完成。Chrome 验收了 Workflow 等待审核、Approve 后 TaskRun 和 Workflow 成功、Reject 终止 TaskRun，以及独立 TaskRun 审核。
- G1-05 恢复：完成范围内接线。页面加载时按项目分页查询 Review Journal 并调用 OperationRecoveryService；刷新恢复和重复提交均通过验证。
- G1-06 旧 Review 路径退役：完成。Review 路由不启用 `useAgentTasks`；Chrome Storage 监视与代码扫描未发现 Review / Approval / Execution 旧业务 Key 的读取或写入。Export 仍使用的共享执行模块保留。
- G1-07 UI/UX：完成本阶段检查。保留 Industrial Creative 视觉；窄屏 390px 无横向溢出；加载、空状态、错误/状态通知、键盘焦点轮廓均有实现。

## 验收摘要

- `npm test`：156/156 通过，0 失败。
- `npm run typecheck`：通过。
- `npm run lint`：通过。
- `npm run build`：通过。主 JS chunk 470.51 kB，低于 500 kB 警告线；Review 工作台独立 chunk 6.16 kB。
- `npm run test:browser:g1`：独立临时 Chrome Profile 通过，包括列表、详情、三种决策、AssetVersion、TaskRun / Workflow 联动、刷新、双标签冲突、历史 Asset 删除追溯、窄屏、项目隔离和旧存储监视。
- `npm run test:browser:e1`：通过。
- `npm run test:browser:f1`：通过。
- `npm run test:browser:d1`：通过 A–L。
- `npm run test`：156/156 通过，0 失败。

## 未解决事项

无阻断 G1 验收项。见 `unresolved-issues.md` 中列出的阶段外边界。
