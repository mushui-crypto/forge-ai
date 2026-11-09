# Service 契约与职责报告

## 入口与公共约束

`createServiceLayer(dependencies, adapter?)` 从 `src/services/index.ts` 构造 Project、Canvas、Asset、Task、Agent、Workflow、Review 和 Recovery 服务。依赖包含 B01/B02/B03 基础设施；测试可注入时间及故障点。默认 Agent Adapter 为 Mock。公共 Service 命令返回 `AsyncResult<T>`；故障包含稳定错误码，跨事务未完成时带 `recoveryId`。写命令验证输入、项目归属、expected revision、幂等键及现存收据，在锁上下文内准备冻结 Journal。

## 对外方法概览

| 服务 | 当前公开方法（实现名） | 主要持久化责任 |
|---|---|---|
| ProjectService | `create`、`get`、`list`、`updateContext`、`updateGameSpecification` | Project、Context、GameSpecification、全局目录及全局创建收据 |
| CanvasService | `create/createDocument`、`get/list`、`apply/saveDocument`、`saveObject`、`deleteObject`、`attachAsset`、`resolveMaterialReferences`、`recoverOperation` | Canvas 聚合及命令收据；删除对象不删除 Asset |
| AssetService | `saveMaterial/getMaterial`、`create`、`get/getHistory`、`updateSpecification`、`appendVersion`、`restore`、`selectCurrent`、`compare` | MaterialStorage、Asset/Specification/不可变 Version、AssetOperationReceipt |
| TaskService | `create/list/get`、`updatePlan`、`confirmPlan/cancelPlan`、`startRun/controlRun/retry`、`recordStep/finishRun`、`linkWorkflowExecution`、`requestApproval/resolveApproval`、`getRun` | Task、Plan、TaskRun、步骤和日志；仅受控 Runtime 可写执行步骤 |
| AgentService | `captureContext`、`createTask/submitIntent`、`plan`、`startConfirmed/executePlan`、`resumeTask/retryTask/cancelTask` | 读取真实项目/资产快照；所有 Task/Run 写入转给 TaskService；素材和版本转给 AssetService |
| WorkflowService | `createDefinition/getDefinition/saveDefinition`、`getExecution/start/recoverStart`、`advanceNode/control/recoverTransition`、Review 转换协作方法 | Definition、Execution、NodeRun、Transition、固定 Definition/Context 快照，并向 TaskService 登记 Run 关联 |
| ReviewService | `open`、`get`、`decide`、`recover` | ReviewRecord、不可变 ApprovalAction、ReviewOperation；审批产物经 AssetService，执行状态经 Task/Workflow Service |
| OperationRecoveryService | `get/listPending`、`inspectOperation`、`recoverOperation/retryOperation`、`recoverPending`、`abort/resolveOperation` | 读取 Journal 和收据证据；确定性重放或拒绝不安全操作 |

这些方法名是当前实现契约，和冻结文档中逻辑接口可能存在命名差异；例如冻结文档 `createTask` / `startRun` 等在实现中分布到 AgentService 与 TaskService。跨领域的单一权威写入者不变。ProjectService 的 archive 未实现，原因见实现报告。

## 错误、幂等与 revision

- 同一幂等键和语义参数重放原结果；同键不同参数拒绝为 `IDEMPOTENCY_CONFLICT`。
- 可变记录以适当聚合 revision 作条件写入；过期 revision 不覆盖新数据。
- 项目不匹配、缺少/损坏素材、非法状态转换、存储/锁问题使用契约稳定错误码。
- 发生中断时返回 `RECOVERY_REQUIRED` 和 Journal operationId；不能用界面状态或异常文本推断已提交。
- 只允许中止仍为 `prepared` 且没有领域收据、AssetReceipt 或 PinReceipt 证据的命令。已有不可逆提交时只能恢复向前。
- Repository 负责单聚合原子事务；Service 负责 ID、锁、Journal 和跨域协调。

## 无权写入的模块

本阶段页面和旧 UI 没有消费 Service Graph。UI 仍不能直接操作本层多个 Repository 来完成业务；后续页面接入时应通过 Service façade。当前报告不表示 P01–P04 已切换为新数据源。
