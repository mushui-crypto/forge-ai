# P04.5-A｜跨域关系与旧数据兼容 v1

十项原关系决策已 Approved、五项原修订已 Resolved，C2 两项契约修订已批准并冻结；本文件描述后续实现关系，不表示 C2 已完成或执行迁移。类型与方法见 [领域契约](./09-final-domain-contract.md) 和 [Service / Repository](./10-service-interface-contract.md)。

## 关系与校验

```mermaid
erDiagram
 PROJECT ||--o{ PROJECT_CONTEXT : owns
 PROJECT ||--o{ GAME_SPECIFICATION : owns
 PROJECT ||--o{ CANVAS_DOCUMENT : owns
 CANVAS_DOCUMENT ||--o{ CANVAS_OBJECT : contains
 PROJECT ||--o{ MATERIAL : stores
 CANVAS_OBJECT }o--o{ MATERIAL : references
 MATERIAL ||--|| MATERIAL_METADATA : describes
 MATERIAL ||--o{ MATERIAL_STAGE_RECEIPT : staged_by
 PROJECT_COMMAND_OPERATION ||--|| MATERIAL_STAGE_RECEIPT : stages
 PROJECT_COMMAND_OPERATION }o--|| CANVAS_DOCUMENT : imports_into
 PROJECT ||--o{ ASSET : owns
 ASSET ||--|| ASSET_SPECIFICATION : has
 ASSET ||--|{ ASSET_VERSION : has
 ASSET ||--o{ ASSET_OPERATION_RECEIPT : commits
 ASSET_VERSION }o--|| MATERIAL : references
 PROJECT ||--o{ TASK : owns
 TASK ||--|| AGENT_PLAN : current_plan
 TASK ||--o{ TASK_RUN : executes
 TASK_RUN ||--o{ WORKFLOW_EXECUTION : optionally_uses
 WORKFLOW_DEFINITION ||--o{ WORKFLOW_EXECUTION : snapshots
 WORKFLOW_EXECUTION ||--o{ WORKFLOW_NODE_RUN : contains
 TASK_RUN ||--o{ REVIEW_RECORD : requests
 REVIEW_RECORD ||--o| APPROVAL_ACTION : decides
 TASK_RUN ||--o{ ARTIFACT_REFERENCE : produces
 ARTIFACT_REFERENCE }o--o| ASSET_VERSION : points_to
 ARTIFACT_REFERENCE }o--o| CANVAS_OBJECT : points_to
```

图描述**新写入**；旧历史可通过只读 LegacyRecord 呈现缺失项。Project、Canvas、Asset、Task、Workflow 和 Review 的所有读写均带 projectId；ID 存在但项目不同返回 `PROJECT_MISMATCH`。Specification 属同一个 Asset；Version 的 Asset、规范快照、parent、restoredFrom 必须同项目同资产，版本号/ID 唯一；Asset currentVersion 必须指向自己的版本。对象引用、目标版本、节点所属执行及执行所属 Run 均按外键验证。

## Project ID 保存与继承

D1 永久删除资产时保留 Task、TaskRun、Review 和 Canvas 历史标识与快照；历史来源可以指向已删除资产，活动引用仍需有效实体。素材共享引用由可信检查器在整个项目内检查，未完成操作保护素材；删除资产和跨存储素材清理分别提交，由 Journal 恢复。

`canvasSource` 是可选的深只读历史内容快照，包含捕获时完整 CanvasObject 与时间；Task 创建时捕获，Agent 启动 TaskRun 时继承。`Task.source` 和 `Asset.source` 是 ArtifactSource 来源标识，AssetVersion 也保存自身的 source；这些来源标识与对象内容快照职责不同。当前实体引用要求目标存在；来源对象删除后，历史来源 ID 和已保存快照仍可追溯，不重建对象。旧记录缺少快照时保持缺失，不从现有对象推测。

Project 自身的 `id` 就是项目标识。所有**独立持久化或被跨域独立索引**的正式记录必须含 projectId：ProjectContext、GameSpecification、CanvasDocument、独立 CanvasObject、Asset、AssetSpecification、AssetVersion、Task、AgentPlan、TaskRun、WorkflowDefinition、WorkflowExecution、ReviewRecord、ApprovalAction、项目级 ProjectCommandOperation、Workflow/Review Operation、MaterialMetadata、MaterialPinReceipt 和 AssetOperationReceipt。全局项目目录、全局 ID 分配记录、全局 ProjectCommandOperation 和全局 CommandReceipt 使用 `IdScope.global`，不是某个项目的正式实体；全局操作日志和收据的 projectId 为 null，日志的 targetProjectId 仅标识待创建目标。

仅存于聚合根内部的 TaskStep、RunLog、WorkflowNodeRun、Definition nodes/edges、嵌套 MaterialRef、ArtifactSource 和 ExecutionContextSnapshot 的子值可以继承根记录的 projectId；它们若被独立写入或建立跨域索引，必须显式保存 projectId。嵌套快照或素材引用不因省略字段而跳过校验：读取方以父聚合作为项目作用域，查询被引用记录并核对其显式 projectId。TaskRun、WorkflowExecution、ReviewRecord 与 Version 所有跨域引用必须同项目；项目不符停止并返回 `PROJECT_MISMATCH`。

Task 创建快照按 Project、Context 和选择的 Asset/Specification/Version 捕获；TaskRun 启动再独立捕获当时上下文及已确认 Plan。WorkflowExecution 使用其 TaskRun 的执行上下文和选定 Definition revision 的深拷贝；后续项目、资产、规范或流程编辑不改变已有快照。无 Workflow 的 TaskRun 保留空 execution 列表；用户在高级入口启动 Workflow 时依然进入现有 Task/Run，不能新建平行任务模型。Skill/Tool/Model 是 Run 的可选调用记录，真实调用不是本阶段实现。

## 权威写入和跨域命令

| 权威入口 | 权威写入范围 | 其他域通过什么关联 |
|---|---|---|
| ProjectService → ProjectRepository | Project、ProjectContext、GameSpecification | 其他 Service 获取当前修订与快照，不复制成第二个可写 Project |
| CanvasService → CanvasRepository + MaterialStorage + OperationJournalRepository | CanvasDocument/Object 与 `importMaterial` 根操作；`CanvasObject.content.material` 保存正式 MaterialRef | 本地上传经单一 Service 命令；根 Journal 与 staged Blob/Metadata/MaterialStageReceipt 在一个 IndexedDB 事务准备，Canvas Repository 在后续事务提交；由 OperationRecoveryService 恢复；删除对象不删素材。 |
| AssetService → AssetRepository | Asset、Specification、Version、当前指针、来源、CommandReceipt 与 AssetOperationReceipt | Task/Review/Workflow 只保存 ID/不可变快照；审核状态不写进 Version。按 operationId 或 operationName + idempotencyKey 查询资产收据。 |
| AssetService → MaterialStorage（IndexedDB） | 独立 MaterialMetadata（含 `originalFileName`）、Blob、MaterialPinReceipt | Version 中 MaterialRef 继承 Asset 项目作用域；URI 只能经 MaterialStorage 解析，临时 blob URL 不持久化。`save` / `saveMaterial` 对 filename 参与 payload hash。 |
| TaskService → TaskRepository | Task、AgentPlan、TaskRun | AgentService 生成计划/上下文，经 TaskService 提交；Workflow/Review 经命令更新 Run，不直接改字段 |
| WorkflowService → WorkflowRepository | Definition、Execution、NodeRun | Execution 通过 taskRunId 归属 Run；Definition snapshot 与旧原型分别保存 |
| ReviewService → ReviewRepository | ReviewRecord、ApprovalAction、ReviewOperation | 只通过 AssetService 提交版本，并通过 TaskService/WorkflowService 变更执行状态 |
| 各 Service → OperationJournalRepository / IdGenerator | 按作用域保存 ProjectCommandOperation、CommandReceipt 和 ID 注册映射 | 统一项目级锁、全局幂等命名空间、恢复入口；实体权威记录仍由各域 Repository 管理。 |

每个正式实体仅有上述一个 owner。多 Key 不能做原子事务；批准通过 `prepared → asset_committed → decision_recorded → completed` 的持久化日志与同 operationId 的 MaterialPinReceipt、AssetOperationReceipt 恢复，Asset/Version/资产收据在 AssetRepository 同域原子提交，详见 [服务契约](./10-service-interface-contract.md)。普通 Asset.create/append/restore 也需 journal → pin → 资产与收据 → 完成的恢复流程。Workflow 启动及状态同步使用各自持久化步骤与恢复入口；其他 Service 写命令经 OperationRecoveryService 恢复。已批准但 Run 状态尚未同步时仍保留 pending recovery；UI 显示真实待恢复状态，不宣称流程完成。单写者保护与修订检查是实现门禁，不得把 localStorage 的 check-then-set 称为原子 CAS。

### CanvasObject 与 Material 导入关联

同一 project 内一个 Material 可以被多个 CanvasObject 引用，Material 的稳定 URI、项目归属、Metadata 和 SHA-256 由 MaterialStorage 验证。对象保存正式 `MaterialRef`，Object URL 只由 UI 为预览临时创建并在替换、项目切换、卸载时释放。Canvas 上传不创建 Asset 或 AssetVersion；从现有正式 Asset 添加图片时复用其 Version 的 MaterialRef，不复制或改写素材。

Canvas 素材导入根操作以 `ProjectCommandOperation(operationName='importMaterial')` 连接项目、Material 与目标 CanvasDocument。`prepareWithMaterialStage` 是 Journal + staged material 的唯一原子准备入口：既有 IndexedDB stores 在一个事务里同时写入 prepared root、Blob、Metadata、MaterialStageReceipt 和幂等收据；Blob 不写进 JSON。Canvas Repository 的对象提交位于下一独立事务，因此必须按同 root operationId 保持可恢复性，不能称两个步骤跨事务原子。根操作输入保留目标 Document/revision、对象变化、MaterialRef、文件名和 SHA；稳定子操作 ID 与收据使重放不重复创建素材或对象。

prepared/domain_committed 操作中的素材阶段被 MaterialReferenceCheck 保护。失败时保留日志与素材并返回恢复 ID；completed 素材由 Canvas 引用保护。aborted 操作的 staged 素材只可在完整检查 Canvas、Asset、Review 和所有未终结 Journal 后由显式临时清理命令删除。素材损坏、缺失、projectId 不符或 Canvas revision 冲突时停止写入，不覆盖其他项目/对象数据。

所有新 ID 由 IdGenerator 使用 UUID、碰撞检查与可恢复分配记录创建；历史 ID 的类型和值按映射保存，冲突停止。跨项目 Workflow 模板复制为目标项目的新 Definition、ID 和 revision，不复用其他项目的 Definition 引用。物理 `TaskRun` 名称和历史 ID 保留。

## 当前实现与兼容映射

| 当前代码 / 数据 | 新契约的只读映射与后续实现义务 |
|---|---|
| [`App.tsx`](../../../src/App.tsx) `forge-demo-data-v1` 的 Project `{id,name,genre,description,style,specs}` | 保留原始 Project ID 与所有字段；`genre/specs` 保留在兼容扩展，ProjectContext 从实际字段映射并明确迁移版本。没有记录的 GameSpecification 保持未提供，不能用静态演示补齐。SoulPact 和 Ashfall 保持不同 ID。 |
| `forge-canvas-v1-${projectId}` 的对象数组 | 为旧文档派生确定性 ID：`canvas:v1:` + 项目 ID 的 UTF-8 base64url；保留原 key、对象 ID 与所有内容。检查重复对象 ID、无效坐标和碰撞；旧 `group` 是类别，不伪造成层级组。文档不存在时才初始化新文档。 |
| App Asset `id/project/name/type/versions[]` | 旧字符串 Asset ID 原样映射；旧整数 ID 映射为 `legacy-number:<十进制>`，保存原类型和值及双向 ID 表；对原字符串 ID 同名、重复映射或引用歧义暂停。当前 App 读取器只接受字符串，数字支持是迁移器的兼容路径，不声称现有 UI 已支持。 |
| App Version `{number,status,source,note,checked,image}` | 原字段保留，`assetId:number` 可作为候选兼容 ID，先检查全局/同资产冲突并保存映射；原 source 文案仅作 legacyText，不猜 TaskRun。原数组末尾只代表旧代码显示的 latest，不证明用户有持久化 current 指针；将旧展示选择标注为兼容投影。`status/note/checked` 存为旧生命周期/审核投影，不能覆盖新不可变 Version。缺失父版本/规范快照/实际元数据/创建时间为 unknown，旧版本以 LegacyRecord 只读呈现；恢复前需要可验证素材和规范或明确用户补齐，不能虚构。旧 `/assets/...` 或其他路径仅是原始引用：若可读取且字节与归属可验证，迁移时在备份后经 journal 导入对应项目的 IndexedDB 并建立映射；不可用、临时 blob URL 或归属不明时保留原文并标记未解析，不生成伪 MaterialRef。 |
| `forge-agent-tasks-v1` 的旧 Task/嵌套 Run | 保留旧 ID、原始状态/上下文及父项，采用只读 adapter；明确创建新任务继续，不能静默改写旧记录。 |
| `forge-execution-v1` 的 Task、TaskRun、TaskPlan、ContextSnapshot、WorkflowRun | `TaskRun` 就是逻辑 Run，保留物理名称和 ID；`TaskPlan` → AgentPlan 兼容视图。新增必要的任务/运行快照字段须版本化，老快照不补造资产/规范/版本。已有 WorkflowRun.taskRunId 保留并映射为 WorkflowExecution。旧计划、事件和历史不能删除。 |
| `forge-phase04-v1` Definition / Run / AgentTask / ReviewRecord | Definition version、运行时 definition snapshot 和 node run ID 原样保存；可证实父 Run/project 的记录通过 adapter 关联。无唯一父项、节点或项目时只读未归属，禁止分配当前项目。旧 `Waiting for Review/Needs Revision` 的状态映射见状态规则。 |
| P03 `?phase03=1` 中静态暗影剑士及 V1.0–V1.3 | 是示例展示，不是用户历史，不自动导入正式资产。后续将界面接入 AssetService；在接入前明确原型标记。 |
| P04.5 [`assets/repository.ts`](../../../src/assets/repository.ts) | 原型的 string ID、version append、snapshot、review 去重和完整快照可评估复用；但它尚未被 App 使用，Version 内 status/checked、source 字符串、初始规范空快照和客户端 approval 参数与最终修订稿不一致。须在 P04.5-B 中做兼容性修订和实际记录/归属校验，而非直接启用。 |
| `forge-current-project`、`forge-home-drafts`、执行/工作流与所有项目画布 key | 迁移前完整备份所有 FORGE 旧 key 及原文；草稿和导航指针不是业务实体。对其他同源 key 的备份/隐私边界按用户已批准的完整旧数据要求实现并在迁移报告中列明，不能遗漏 FORGE 数据。 |

`TaskRun.workflowRunIds`、旧 `ApprovalRequest`、`ArtifactReference`、legacySnapshot、旧 Version 状态和来源原文都必须保留或可从原始快照回读；本契约不授权删除字段。Task/Run 关联旧 Asset 若只有名称或字符串，不自动关联新的 Asset ID。

### 旧状态与标识的具体投影

- `agent/mock.ts` 旧 Task 的 `planning/ready/running/paused/cancelled/failed/succeeded` 展示为 `planning/awaiting_approval/running/paused/cancelled/failed/completed`；旧 `ready` 表示计划等待确认。旧 Run 的 `running/paused/cancelled/failed/succeeded` 同名保留，`planning` 映射 planning；若旧 Run 出现 `ready`，语义无法证明，保留只读原值并报告。旧实现可能在同一 Run 内重试失败步骤，不可补造多个历史 Run 或尝试 ID。
- `execution/domain.ts` 新旧同名 Run 状态原样兼容，旧 `Task.phase`、`taskStatus` 和 Run 列表保留作为历史读模型；当前 Task 状态由新规则投影。旧有已取消/已失败 Run 不因迁移重新运行。
- Phase 04 `ReviewRecord.nodeRunId` 可能来自 nodeRun.id，也可能回退为 nodeId；只有能在所属 Run 唯一匹配 nodeRun 的情况才形成新节点关联。否则保留 legacy snapshot 原值及未解析原因，禁止把 nodeId 当成 nodeRunId 猜测。
- P04.5 原型当前把旧 `versions[]` 最后一条设置为 currentVersionId；这只能解释为对旧 UI `latest()` 的展示兼容，不能作为用户显式选择的历史事实。迁移报告须标记该投影；没有可验证规范快照或素材的旧版本保持只读，直到用户提供明确值。

## 迁移、切换和回滚顺序（未来实施）

1. 在隔离环境 dry run：盘点所有 FORGE 旧 key、旧 IndexedDB 数据及可验证的旧素材引用和未识别版本；备份完整旧数据原文、可读取素材字节/元数据、清单和校验摘要并验证可恢复。缺失或不可恢复的临时 blob、未知数据版本、ID 碰撞、项目归属/版本关联不明确时，停止相关迁移并报告，不写新权威记录；不能只备份 localStorage 而声称已备份其他已存在的 FORGE 数据。
2. 在可靠单写者保护下，冻结参与迁移的旧写路径并核对快照未变化；建立带 schemaVersion 的新域数据包，校验映射及引用。旧 key 保留原文；旧客户端仍在写时不得启用新权威源。
3. 验证新包完整、项目与来源隔离后，以显式来源标记切换读取；其他页面必须同时遵循该权威来源，不能继续双写。中断时恢复日志或只读并提示，不按 toast 猜提交结果。
4. 回滚切换回旧读取源之前校验旧值与快照；旧值已变化则停止、展示差异并导出，禁止覆盖。保留新包、所有已引用 IndexedDB Blob/元数据和回滚后产生的修改；备份/导出清单覆盖可验证的素材字节与摘要。明确这些修改不会自动回写旧包。
5. 在真实浏览器隔离数据中验证刷新、双标签竞争、Web Locks 不支持/超时/丢失/释放异常、IndexedDB 内容刷新可读、素材缺失、跨存储失败、幂等和 ID 碰撞、回滚及再次恢复，并核对 Ashfall 原值；才进入页面切换。当前 P04.5 原型的内存替身测试不足以证明应用级切换或回滚。

## 审批与剩余确认

版本展示、跨项目模板复制、单 TaskRun 单活动 Workflow、恢复旧规范快照、多 Asset 显式选择、锁失败只读、Task/Run 物理兼容、版本不可变、Workflow 可选和跨域日志/收据均已 Approved；素材持久化、IdGenerator、项目继承、资产收据和 Web Locks 降级五项修订已 Resolved。依据用户本轮要求，等待用户对修订后的四份契约最终确认；确认前不启动 P04.5-B。

## H1 Export 关系与持久化（Approved）

```mermaid
flowchart LR
  Project --> ExportRecord
  ExportRecord --> SourceSnapshot
  SourceSnapshot --> AssetVersionSnapshot
  SourceSnapshot --> ReviewSnapshot
  ExportRecord --> ExportFileMetadata
  ExportFileMetadata --> FileBlob
  OperationJournal --> ExportRecord
  CommandReceipt --> ExportRecord
```

来源有效实体检查发生在新请求及尚未提交文件的生成/恢复中；历史 SourceSnapshot 是深只读记录，不要求反向实体永远存在。Asset / AssetVersion 永久删除不删除历史导出；不重新创建来源。未完成导出是全局素材引用检查器的正式输入，检查器缺失/损坏拒绝素材清理。检查与新引用写入共用项目锁；项目间素材引用仍禁止。

同一 forge-p045-infrastructure 数据库增量 v3 → v4，新建 export_records（keyPath id，projectId 索引）与 export_files（keyPath id，projectId / exportId 索引）。导出文件 Blob 和元信息同记录，ExportRecord、文件与收据同事务提交。原 Object Store、数据和 localStorage 原值保留，不迁移或重置。已知旧版本升级事务失败整体回滚；未知 schema 拒绝写入，升级阻塞明确提示关闭旧连接。新版数据库禁止交给旧客户端不安全降级；数据库被清除/逐出时提示备份或重新导入，不静默重建。

根 Journal 在文件副作用前持久化。生成、收据提交和 Journal 完成之间采用确定性向前恢复；不把跨 Repository 协作称为跨事务原子。ready 历史文件本身不再依赖源 Material 存活；未完成操作保护素材直至可确认完成或受控终止，H1 不增自动清理和过期。
