# P04.5-A｜状态流转规则 v1

资产生命周期为正常 → 垃圾箱 → 恢复为正常或永久删除。垃圾箱无自动过期；软删除和恢复不创建版本。永久删除前检查活动 TaskRun、Workflow、Review 和未完成 Journal；保留历史任务与审核，素材依据完整可信引用检查处理。永久删除通过稳定操作 ID、独立收据和 Journal 恢复，不允许重建已删除资产。

Canvas 来源任务创建时捕获对象快照。后续修改或删除 CanvasObject 不改变已保存的 `canvasSource`；快照深只读且可选。删除来源对象不重建该对象。Agent 创建 TaskRun 时继承 Task 的来源快照。

状态定义以 [领域契约](./09-final-domain-contract.md) 为准；原十项决策、五项修订和 C2 两项契约修订均已冻结。此处定义逻辑行为，不代表实现或验收已通过。状态变更只能由对应 Service 命令执行；拒绝非法迁移返回 `INVALID_TRANSITION`，相同幂等命令返回原结果，不重复发事件或产物。

## AgentPlan 与 Task

| 当前 Plan | 命令 / 前提 | 下一状态 |
|---|---|---|
| draft | 计划可审查后提交确认 | awaiting_confirmation |
| draft / awaiting_confirmation | 编辑计划或选择 Workflow；revision 增加，清除旧确认 | awaiting_confirmation |
| awaiting_confirmation | 用户确认当前 revision | confirmed |
| draft / awaiting_confirmation | 用户取消 | cancelled |
| confirmed | 首次 Run 启动前用户取消计划 | cancelled |

创建 Run 后 confirmed 的计划 revision 和 Run 内快照不可变；新任务或新计划 revision 通过明确命令创建，不覆盖历史。Task 是目标且不单独存一份与 Run 冲突的状态。没有 Run 时，由 Plan 映射 `draft → draft`、`awaiting_confirmation → awaiting_approval`、`confirmed → queued`、`cancelled → cancelled`；计划构造的瞬时阶段显示 `planning`。已有 Run 时只根据 `latestRunId` 对应状态映射：`pending → queued`、`planning → planning`、`awaiting_approval → awaiting_approval`、`running → running`、`paused → paused`、`succeeded → completed`、`failed → failed`、`cancelled → cancelled`。查看历史 Run 不改变 Task 当前状态。

## TaskRun

```mermaid
stateDiagram-v2
  [*] --> pending: 已确认计划 / 创建 Run
  pending --> planning: 准备运行
  pending --> running: 直接执行
  planning --> running: 准备完成
  planning --> awaiting_approval: 运行期确认
  running --> awaiting_approval: 人工审核
  awaiting_approval --> running: 批准或重新生成
  running --> paused: 暂停
  paused --> running: 恢复
  running --> succeeded: 全部必需步骤完成
  pending --> cancelled
  planning --> cancelled
  awaiting_approval --> cancelled: 用户取消或拒绝
  running --> cancelled
  paused --> cancelled
  planning --> failed
  running --> failed
  awaiting_approval --> failed: 无法恢复的提交错误
```

执行创建时冻结计划、项目/上下文、资产/规范/版本及预算快照；确认后可不创建 WorkflowExecution 直接调用 Mock Tool。`failed/succeeded/cancelled` 是该 Run 的终态，不允许进入 running；失败重试创建新 Run、新 runNumber 和新的执行快照，历史完整保留。`succeeded` 之后再次执行是显式新 Run；`cancelled` 之后用户可显式创建新的 Run，但不能恢复旧 Run。TaskService 先校验所属项目、最新有效运行和活动执行，禁止并发启动两个未终结 Run。失败或取消不清空已有资产/画布。

TaskStep 允许 `pending → running | cancelled`、`running → awaiting_approval | succeeded | failed | cancelled`、`awaiting_approval → running | succeeded | failed | cancelled`；终态不可复活。仅受控 Runtime 经 TaskService 更新步骤、追加日志并检查依赖；失败步骤重试使用新 Run，旧步骤记录保留。计划步骤与运行步骤通过固定的 sequence 关联，Run 仍有必需步骤未成功时不能标记 succeeded。

## WorkflowExecution 与 NodeRun

| 当前 execution | 允许转换 | 约束 |
|---|---|---|
| pending | running / cancelled | 必须关联运行中的同项目 TaskRun，definition revision 与快照固定，DAG 无环；同一 Run 最多一个未终结 WorkflowExecution |
| running | paused / awaiting_review / succeeded / failed / cancelled | 按依赖执行；需要 Review 的节点必须先进入 awaiting_review；只有全部必需节点完成可 succeeded |
| paused | running / cancelled | 取消与恢复须同步所属 Run 状态；不能越过审核 |
| awaiting_review | running / needs_revision / cancelled / failed | 批准动作提交完成后继续；退回进入 needs_revision；拒绝/取消按命令结束 |
| needs_revision | running / cancelled | 用户显式重新生成才运行；新建节点尝试和新的 ReviewRecord，保留旧记录 |
| succeeded / failed / cancelled | 无 | 终态不复活；失败重试建立新的 TaskRun 与 WorkflowExecution |

NodeRun 单次尝试的状态为 `pending → running → succeeded | failed | cancelled`；Human Review 节点 `running → awaiting_review → succeeded | failed | cancelled`。退回时保留该次审核记录与节点结果，重新生成追加新 NodeRun，旧等待审核节点标记 cancelled 并记录原因。每次尝试使用独立 ID 和递增序号，不能清除旧输入、输出与日志。Workflow `awaiting_review/needs_revision` 在 Run 层投影为 `awaiting_approval`；全部可选 Workflow 完成且直接步骤完成后 Run 才可成功。

## ReviewRecord / ApprovalAction

| 当前 Review | 操作 | 结果 |
|---|---|---|
| open | 批准 | 校验 Run、可选 execution/node、目标 Asset/Version 和项目后进入 committing；写入持久化 ReviewOperation。若有目标资产，先幂等追加输出版本，最后 Action 与 Review approved。 |
| committing | 重试/恢复 | 根据 operation ID、payload hash、MaterialPinReceipt 和 AssetOperationReceipt 继续未完成步骤；状态完成后才返回 committed。不可并发退回、取消或重复创建版本。若 revision 冲突且确认没有资产提交收据，可显式 abort operation 并回到 open；已有收据时只能恢复至完成。 |
| open | 退回 | 追加 request_changes Action，进入 changes_requested；工作流进入 needs_revision；重新生成创建新的 ReviewRecord。 |
| open | 拒绝 / 用户取消 | 拒绝追加 reject Action、进入 rejected；取消进入 cancelled。Run/Workflow 按用户取消终结或由 Service 记录不可恢复错误。 |
| approved / changes_requested / rejected / cancelled | 新决策 | 拒绝；同一原始幂等键及相同参数返回原回执，不重复写。 |

ApprovalAction 一旦产生不可变。ReviewService 必须基于权威 ReviewRecord/NodeRun，而不是信任客户端传入的 `approved` 字符串。资产版本已写但 Review/Run 尚未同步时，operation 保持待恢复；已记录决定但 Run 更新失败时也不得标记 operation completed，重放完成剩余状态更新。

## Asset / Specification / Version

- Asset 的 `currentVersionId` 可切换到本资产任何版本；切换只更新 Asset revision。
- Specification 保存新增 revision，不改变已有 Version 或产生版本。普通追加深拷贝提交时的当前规范和素材引用；恢复沿用被恢复版本的规范快照，审核输出使用已固定的 Run 规范快照。实际元数据只能来自实际文件信息或明确未知值。
- Version 创建后不变；从历史版本继续迭代或恢复都追加新 ID/版本号，父版本必须较早且同资产。恢复额外记录 `restoredFromVersionId`。版本审核、交付状态使用独立 Review/生命周期投影。
- 同一 ReviewOperation 重放返回原 Version；同 key 不同输入报 `IDEMPOTENCY_CONFLICT`。同画布来源默认复用既有 Asset，用户明确选择独立创建可产生第二个 Asset。

## 素材与操作日志

Canvas 素材导入根操作专用 `ProjectCommandOperation(service='CanvasService', operationName='importMaterial')`，沿用 Journal 的 `prepared → domain_committed → completed` 状态，不增加一套并行业务状态。Root `prepared` 与 staged Blob、MaterialMetadata、MaterialStageReceipt 在一个 IndexedDB 事务中一并生效；事务中止时四者均不可见。CanvasRepository 在后续事务保存同 operationId 的 CanvasObject/CommandReceipt，随后 Journal 前进到 `domain_committed`，最后 `completed`。两次事务之间无原子性声明。

```mermaid
stateDiagram-v2
  [*] --> prepared: 同一事务提交 root Journal + staged Blob/Metadata/StageReceipt
  prepared --> domain_committed: CanvasRepository 已有同 root 的正式收据
  domain_committed --> completed: 保存稳定结果快照
  prepared --> prepared: 锁、存储或 revision 冲突；保留素材和诊断日志
  domain_committed --> domain_committed: 完成日志失败；按收据恢复
  prepared --> aborted: 用户显式中止且 Canvas 收据不存在
  aborted --> cleanup_eligible: 引用检查确认无正式/未终结引用
```

素材阶段和 Canvas commit 的稳定子操作 ID 位于根输入：`subOperationIds.materialStage` 与 `subOperationIds.canvasCommit`。Root 重放必须校验原 projectId、Document、expectedRevision、文件名、MIME、字节大小和摘要、对象草稿与替换目标；任何差异返回 `IDEMPOTENCY_CONFLICT`。阶段收据缺失或素材摘要不符时不生成替代素材/对象，保留原 prepared Journal 并返回 `RECOVERY_REQUIRED`、`MATERIAL_MISSING` 或 `CORRUPT_DATA`。Canvas revision 冲突不覆盖当前文档；必须由用户检查并显式 abort 或修正后用新命令键重新导入。

未终结根操作是 temporary 素材的有效引用，禁止 `deleteTemporary`；completed 的素材由正式 Canvas MaterialRef 保护。只有 aborted 操作且正式引用检查确认无 Canvas、Asset、Review 或其他未终结操作引用后，才允许显式清理。CanvasObject 删除不自动删除素材。兼容旧 metadata 的缺失 `originalFileName` 只读映射为 `null`，不改变该素材的 operation 状态或收据。

| 对象 / 当前状态 | 允许转换 | 安全条件 |
|---|---|---|
| Material / temporary | pinned | 素材字节和元数据已在 IndexedDB 提交；在项目锁内以 operationId 写入 pin 标记及 MaterialPinReceipt。 |
| Material / temporary | 已删除 | 同项目下无 AssetVersion、Canvas 或未终结 Operation 引用，项目锁内复查；否则 `MATERIAL_REFERENCED`。 |
| Material / pinned | 保持 pinned | 即便版本尚未提交也不当作临时素材自动删除；素材缺失时返回 `MATERIAL_MISSING`、保留版本与恢复记录。 |
| ProjectCommandOperation / prepared | domain_committed → completed | 逐项执行固定输入；域记录与 CommandReceipt 同域原子写入，资产写入还包含 AssetOperationReceipt。跨域步骤完成后才返回成功。 |
| Operation / prepared | aborted | 用户明确中止，且核实正式领域提交与资产收据均不存在；已 pin 素材保留并列入恢复报告。 |
| Operation / domain_committed | completed | 查询收据并恢复剩余步骤，不能删除已提交 Version；输入不符返回 `IDEMPOTENCY_CONFLICT`。例外：WorkflowStart 已创建但未关联且 Run 已终结时，先将 execution 标记 cancelled 并保留历史，再将该启动操作标记 aborted；不得继续执行或删除记录。 |

AssetOperationReceipt 和 MaterialPinReceipt 一旦提交不可修改/删除；ReviewOperation 重放先查询收据，以相同 operationId 获取原 outputVersionId。普通规范更新不创建 Version，恢复版本使用原 Version 的规格快照。

## 写锁与恢复状态

仅在支持 Web Locks 且成功获得对应项目锁（创建项目还需全局目录锁）后写入。浏览器不支持时明确提示只读，所有 Service、IdGenerator、MaterialStorage、后台重放与迁移写入均关闭；读取/本地预览仍可用。获取失败/超时、锁丢失或释放异常时立即停止任何后续写入；已提交结果保留，不假称回滚。再次取得锁后以 operation ID 核对 journal 和收据，完整恢复或报告冲突。旧客户端不参与锁时不能启用新权威写路径。

后续验收必须实际覆盖两个标签争锁、锁获取超时、释放/持锁页异常、提交各阶段刷新与恢复；还需覆盖素材保存后刷新读取、丢失/逐出、临时素材引用保护、ID 碰撞和回滚。此处为测试要求，本轮未执行浏览器测试或迁移。

## 现有状态兼容

`execution/domain.ts` 的 `TaskRun` 状态集合可直接作为基础；旧 `Task.phase` / `taskStatus` 是当前投影，迁移时保留 ID。旧 Phase 04 `Queued/Running/Paused/Waiting for Review/Needs Revision/Completed/Failed/Cancelled` 分别适配为 `pending/running/paused/awaiting_review/needs_revision/succeeded/failed/cancelled`；旧 node 状态 `Completed` 映射 succeeded。必须保留 legacy snapshot 与原值，未知状态或无法验证 Run/项目归属只读并报冲突，不强行迁移。当前代码把待审核投影为 Workflow paused，不能当作新状态已实现。

## H1 Export 状态机（Approved）

```mermaid
stateDiagram-v2
  [*] --> prepared
  prepared --> generating: explicit generate
  generating --> ready: file and receipt committed
  generating --> failed: diagnosable failure
  prepared --> failed: invalidated dependency
  failed --> generating: retryable original operation
  ready --> ready: idempotent replay
```

create 捕获固定 AssetVersion 来源快照；prepared / generating / failed 的未完成操作保护素材，不允许删除与新引用竞争。恢复始终经过项目锁和 Guard。失败记录不阻断其他独立操作；retryable=false 不能自动推进，保留日志并提示处理原因。失败持久化本身失败时，以原 Journal 为恢复依据，不声称失败状态已经提交。

ready 只在 ExportRecord、Blob、metadata、CommandReceipt 原子提交后成立；根 Journal 未完成则以收据向前完成。ready 不回到 generating，不再生成文件。文件已生成、下载已触发、下载触发失败和浏览器落盘未知是不同事实；后三项不改变 ExportStatus。原文件内容和审核结果均不受导出状态变化影响。
