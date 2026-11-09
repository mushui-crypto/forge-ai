# 旧 Workflow 业务层退役报告

## 已退役

- 删除旧 Phase04 Workflow 页面 `src/phase04/Phase04.tsx`。
- 删除无调用方的 `src/phase04/artwork.ts`。
- Workflow App 路由不再加载 Phase04 旧页面、旧本地 tick 或 `forge-phase04-v1` 数据。
- Workflow 页面不再从旧 Agent/Execution store 投影 Task/Run。

## 保留的共享模块

- `src/execution/storage.ts`（`forge-execution-v1`）、`src/execution/domain.ts`、`src/execution/workflow.ts` 和旧 `useAgentTasks` 仍有 Review、Export 或非 Workflow 页面消费者。本阶段没有将这些共享路径用于 Workflow 正式页面，也未删除它们以免破坏阶段外页面。
- Review/Export 页面全面接线不属于 F1，因此旧共享路径留待各自阶段处理。
- `forge-phase04-v1` 在 F1 Chrome 脚本中仅作为读写监控目标；测试单元中保留旧 Key 是为了验证新 Store 不覆盖旧值。

## 扫描与浏览器证据

生产 `src/` 中没有 `forge-phase04-v1` 读写代码，也没有旧 Phase04 页面的导入。Chrome 通过 Storage 原型监控 `getItem`、`setItem`、`removeItem`，Workflow 使用期间旧 Key 读写次数为零。旧 `forge-execution-v1` 仍在共享 Review/Export 入口，符合范围边界。
