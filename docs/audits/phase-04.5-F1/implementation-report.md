# F1 实施报告

## 结果

Workflow 页面现经 Facade 调用正式 Workflow、Task、Agent、Review 和 Recovery Service。Definition 与 WorkflowExecution 独立读取和展示；UI 的 Definition mapper 只承担表单 ViewModel 映射，不作为持久化模型。

Definition 支持项目列表、创建、修订保存和跨项目复制。复制读取源项目 Definition，再在目标项目调用正式创建命令，得到新 Definition 与 Node/Edge ID。Execution 启动前先创建/确认 TaskRun，再以项目一致的 TaskRun 启动 WorkflowExecution；TaskRun 可以独立运行，Workflow 仍为可选能力。

执行推进由用户显式操作触发。WorkflowService 校验依赖节点、状态转换和所属 TaskRun，并通过 Journal、收据、幂等 ID 与 OperationRecoveryService 处理跨域恢复。执行状态映射自正式记录；Mock 节点输出在 UI 中标注为模拟结果。

## 页面与模块

- 新增 `src/phase04/WorkflowServiceWorkspace.tsx`、`useFormalWorkflow.ts`、`formal-workflow-model.ts` 和 `workflow-service-workspace.css`。
- `src/App.tsx` 将 Workflow 路由改为懒加载正式页面，不在该页面加载旧 Agent Mock 状态。
- `src/app/service-access/facades.ts` 补充页面所需的 TaskRun/计划/步骤/结束 Facade 操作。
- 删除旧 `src/phase04/Phase04.tsx` 和已无消费者的 `artwork.ts`。
- `src/phase04/model.ts` 与 `src/execution/*` 中仍由 Review/Export 或 Agent 页面共享的代码保留；其用途见 `legacy-retirement-report.md`。

## Service 状态闭环修复

- `WorkflowService.advanceNode` 在服务端校验 Definition 快照中的前置边，前置节点未成功时拒绝启动后继 NodeRun。
- 节点执行成功/失败时同步 TaskStep 与 TaskRun 终态；Review 等待、通过、要求修改和驳回维持 Workflow 与 TaskRun 的对应状态。
- `WorkflowService.saveDefinition` 为新增节点分配新正式 ID，并将 Edge 的端点映射到对应节点 ID。
- TaskService 增加内部同锁上下文读取，避免 Workflow 持有项目锁时重新申请相同锁而永久等待。
- 同一 TaskRun 的活动 WorkflowExecution 限制由正式 Service/Repository 保持。

## 验证

参见 `workflow-definition-report.md`、`workflow-execution-report.md`、`task-review-integration-report.md` 和 `browser-test-results.md`。所有测试均为实际运行记录；未把自动化模拟称为 Chrome 测试。
