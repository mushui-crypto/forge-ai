# G1 Review Management 实施报告

## 范围

将现有审核页接入正式 Service Graph，覆盖正式记录读取、审核决策、TaskRun / Workflow 同步、资产版本输出、恢复和旧 Review 页面状态退役。未启动 Export 接线、真实模型、后台 Worker 或 H1。

## 实施结果

- Review 页面独立为懒加载工作台，按 `projectId` 重新挂载和读取。
- 审核队列使用 ReviewService 分页查询；状态筛选只针对正式 ReviewRecord。
- 详情使用 ReviewService、TaskService、AssetService 的正式 Facade 能力，展示项目、任务意图、Task ID、TaskRun、WorkflowExecution、NodeRun、目标 Asset / AssetVersion 和 Canvas 来源快照。
- Approve / Reject / Request Changes 通过 ReviewService 提交；结果显示状态通知与不可变决策历史。
- Approve 目标资产时从 TaskRun 执行快照读取素材及实际元数据，通过正式 AssetService 审核输出创建新 AssetVersion；不覆盖已有版本。
- 页面启动按项目分页扫描待恢复 Journal，并通过 OperationRecoveryService 恢复 Review 操作。错误保留可见并可刷新重试。
- Service 对没有既有幂等操作、但已处于 `committing` 的审核拒绝竞争决策，返回 `REVISION_CONFLICT`。
- 390px 窄屏无横向溢出，焦点轮廓可见；审核状态同时以文字呈现。

## 修改文件

- `src/review/ReviewWorkspace.tsx`：正式审核列表、详情、决策、来源和恢复。
- `src/review/review.css`：工作台栅格、窄屏折叠、焦点可见和内容换行。
- `src/App.tsx`：Review 路由懒加载并按项目隔离；禁用 Review 页面旧 Agent Hook。
- `src/app/service-access/facades.ts`：增加正式 Review 详情访问，保留完整详情和动作历史。
- `src/services/review/review-service.ts`：并发 competing decision 的保守拒绝。
- `scripts/g1-review-browser.mjs`、`package.json`：真实 Chrome 验收入口与场景。

## 结果真实性

执行器仍为既有本地 Mock Adapter。浏览器报告描述的是 Mock Runtime 经正式 Service Graph 生成和持久化的数据，不代表真实 AI 生成。

## 截图

- [待审核列表](review-pending.png)
- [审核通过](review-approved.png)
- [已删除资产的历史审核追溯](review-deleted-asset-history.png)
- [390px 窄屏](review-narrow.png)
- [Ashfall 隔离](review-project-isolated.png)
