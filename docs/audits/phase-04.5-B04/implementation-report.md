# P04.5-B04｜Service Integration 实施报告

日期：2026-11-08  
范围：前端 Mock Service、跨 Repository 协调及恢复；未启动 B05。

## 结果摘要

已新增可独立构造的 Service Graph，入口为 `src/services/index.ts`。七个领域 Service 均使用 B01 的 Result / 错误、ID 分配、项目锁和写 Guard，并通过 B03 Repository、IndexedDB MaterialStorage 及 OperationJournal 工作。新增 `OperationRecoveryService` 为跨域命令提供查证、重放、中止和待恢复扫描。

| Service | 当前能力 |
|---|---|
| Project | 创建、项目/目录读取、列表、Context 和 GameSpecification 更新 |
| Canvas | 文档/对象创建与更新、对象删除、资产版本关联、素材解析、命令恢复 |
| Asset | 素材保存/读取、资产和规范创建/更新、追加/恢复/选择版本、历史与比较 |
| Task | Task/Plan/Run、状态控制、重试、步骤/日志、Workflow 关联、审批状态读取 |
| Agent | 执行上下文快照、计划、确认执行、重试/暂停/恢复/取消；执行器为 Mock Adapter |
| Workflow | Definition、Execution、节点状态、暂停/恢复/取消/重生成及 Review 转换 |
| Review | 审核创建、批准/退回/拒绝、不可变 Action、资产输出及恢复 |

上述实现不是 UI 接线。`createServiceLayer()` 尚未被 `src/App.tsx`、Canvas 或旧页面调用；现有页面继续使用自己的旧数据路径。B04 未读取或更改旧 localStorage/Phase 04 存储，也未迁移数据或接入模型 API。

## 关键实现

- Service 经依赖注入组装，不由 UI 直接协调多个 Repository。
- 跨域命令使用冻结的 `ProjectCommandOperation` / OperationJournal 状态和领域权威收据；同一业务步骤通过稳定 operationId、幂等键及 payloadHash 重放。
- IndexedDB 单事务只保证本事务原子性。Journal 用于跨事务向前恢复；不宣称 Project、MaterialStorage、Asset、Review 等跨存储操作是一个原子事务。
- Review Action 与 `decision_recorded` 在 Review 聚合事务内提交；审核输出先核验素材和项目快照，再 pin，并由 AssetService 创建不可变版本及权威 AssetOperationReceipt。
- Agent 只调用注入的 Mock Adapter，产物显式标记 `mock`；没有真实 AI 请求。
- 相同项目的嵌套服务共享受控 LockContext。独立 Chrome 曾发现 Review 持锁时重入 Workflow 导致 Web Lock 自锁；改为传递已有上下文并以持锁 Repository 查询，已通过最终 Chrome 复测。

## 限制

冻结的 Project 实体没有 archive 字段，也没有 archive 状态规则；虽然 B04 任务列举 `archiveProject`，本轮未擅自扩展契约，因此当前 ProjectService 不提供 archive。该差异和 Workflow 审批后 TaskRun 生命周期边界列于 [遗留问题](./unresolved-issues.md)。

## 验证

- `npm test`：92 项通过，0 失败、0 跳过；其中 B04 Service fake-indexeddb 场景 13 项。
- `npm run typecheck`：通过。
- `npm run lint`：通过。
- `npm run build`：通过；入口 JS 467.28 kB（gzip 144.41 kB），无超过 500 kB 的主 JS 告警。
- `npm run test:browser:p045-b04`：独立 Chrome 真实 IndexedDB / Web Locks 场景 7 个 PASS 检查点通过。模拟测试和浏览器结果分别记录在 [自动化验收](./end-to-end-test-results.md) 与 [浏览器验收](./browser-test-results.md)。

完整 Service 方法边界见 [Service 契约报告](./service-contract-report.md)。
