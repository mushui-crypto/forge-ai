# P04.5-A｜统一领域契约 v1

**状态：契约已冻结，含用户批准的 P04.5-B06-01-R1-Canvas-C2 addendum；不代表 C2 已实现。** 十项原决策为 Approved，五项原修订为 Resolved，C2 两项修订为 Approved。任何语义或不兼容字段变更须修订版本并重新评审。C2 的实现状态和测试证据见 `docs/audits/phase-04.5-B06-01-R1-Canvas-C2/`。

## 通用规则

1. 以下为逻辑接口，**不要求重命名当前物理字段或 key**。ID 为非空、稳定、命名空间内唯一的字符串；时间为 UTC ISO 8601；revision 是正整数。独立持久化的正式实体必须保存 `projectId`；Project 根实体以自身 `id` 表示项目，不重复保存 projectId。仅作为聚合内部值持久化的嵌套记录（如 TaskStep、RunLog、WorkflowNodeRun、MaterialRef、快照及其子项）可继承聚合根的 projectId，不能独立脱离父项持久化；若独立存储或被跨域索引，须显式携带 projectId。所有跨域引用均验证所属项目。新 ID 统一通过 IdGenerator 分配并碰撞检查；SoulPact 与 Ashfall 保留独立项目 ID。
2. 新记录字段按下列要求完整；历史未记录、冲突或无法归属的数据不伪造值，而走 `LegacyRecord` 只读兼容视图。未确认的历史信息不写成 null 后当作已确认业务事实。Migration 须保留原文、原 ID、校验与映射报告。
3. 每个实体有一个权威写入 Service；Repository 是唯一存储写入口，UI 不直写核心持久化。单次写入只提交一个已验证命令；跨域恢复见 [服务契约](./10-service-interface-contract.md)。
4. 数据和快照只保存可序列化值/引用；素材为 Mock 时显式标识。目标规范不等同实际文件元数据。自然语言、画布、编辑器、手动 Workflow 入口复用同一 Task/TaskRun。WorkflowExecution 对 TaskRun 可选。

## 基础类型

```ts
type Id = string; type IsoDate = string; type Revision = number;
type ProjectId = Id; type TaskId = Id; type RunId = Id;
type AssetId = Id; type VersionId = Id; type SpecId = Id;
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type DeepReadonly<T> = T extends readonly (infer U)[] ? readonly DeepReadonly<U>[] : T extends object ? {readonly [K in keyof T]:DeepReadonly<T[K]>} : T;
type SourceKind = 'manual' | 'canvas' | 'task' | 'workflow' | 'legacy';
type ArtifactSource = {
  kind: SourceKind; taskId?: TaskId; taskRunId?: RunId;
  workflowExecutionId?: Id; canvasDocumentId?: Id; canvasObjectId?: Id;
  legacyText?: string; // 仅保留原文，不据此猜 ID
};
type MaterialRef = { id: Id; uri: string; mediaType: string | null; mock: boolean };
type ActualMetadata = { width: number | null; height: number | null; format: string | null; sizeBytes: number | null };
type MaterialMetadata = { projectId: ProjectId; materialId: Id; uri: string; originalFileName: string | null; mediaType: string | null; sizeBytes: number; sha256: string; actual: ActualMetadata; mock: boolean; state: 'temporary'|'pinned'; createdAt: IsoDate };
type ArtifactRef = { kind: 'asset_version'|'canvas_object'|'build'; id: Id };
type LegacyRecord<T> = { kind: 'legacy-read-only'; rawSnapshotRef: Id; value: Partial<T>; unresolved: string[] };
```

`legacyText` 仅用于来源历史；新任务/画布/工作流来源必须保存相应结构化 ID。MaterialRef 的 `id/uri/mock` 必填，未知格式可为 null；不得从目标规格或图片后缀推导实际元数据。

### MaterialRef 的持久化语义

Mock MaterialStorage 使用浏览器同源 IndexedDB 保存素材字节、元数据、操作收据和状态。`uri` 是内部稳定标识 `forge-material:///p/<项目ID的UTF-8-base64url>/<素材UUID>`；项目编码放在路径而非会被 URL 解析器转为小写的 host 中。`id` 与 URI 的素材 UUID 一致，解码后的项目部分必须等于持有它的聚合 projectId。该 URI 只交给 MaterialStorage 解析，并不是 HTTP 地址；页面经 `get` 取到 Blob 后可创建临时 blob URL 预览，卸载后释放。`blob:`、`data:`、临时签名 URL 不能作为持久化 MaterialRef.uri。预置图片用于正式版本前也须导入 MaterialStorage；不得把构建目录路径或目标规格当作持久化文件事实。

已提交素材跨同一浏览器配置/同源刷新可重新读取；IndexedDB 被清除、逐出、权限禁止或配额不足时必须明确报错并保留关联/待恢复状态，不承诺跨浏览器、跨设备或永久保留。备份/导出范围须包含已引用的素材字节、元数据和校验摘要；跨域操作、锁和临时素材释放规则见 [接口契约](./10-service-interface-contract.md)。

`originalFileName` 保存浏览器提供且确认的原始文件名；调用方无法确认时保存 `null`，不得从 URI 或内容猜测。历史 `material_metadata` 行缺少该字段时读取适配视为 `null`，不得为兼容读取而重写原行、摘要或收据。文件名与字节摘要共同参与素材保存命令的幂等输入。

### Canvas 素材导入根操作

Canvas 本地素材导入由一个 `ProjectCommandOperation` 表示：`service='CanvasService'`、`operationName='importMaterial'`，目标同时声明素材 ID 和 CanvasDocument ID。其 JSON `input` 保存 `schemaVersion`、项目/Document、预期 revision、创建或替换意图、CanvasObject 草稿、MaterialRef、原始文件名、MIME、大小、SHA-256、Mock 标记和稳定子操作 ID；Blob 不进入 JSON Journal。素材暂存 Blob 使用现有 IndexedDB `materials` store，Metadata 与素材子操作收据使用现有 stores，不建立第二套素材存储或新数据库。

Journal `prepared` 与 Blob、`MaterialMetadata`、素材阶段收据在**同一个 IndexedDB 事务**建立；该事务原子提交或整体中止，因此不会出现只有 Journal 或只有 staged Blob 的可见状态。完成暂存后，CanvasRepository 在后续**独立事务**提交对象和同根 operationId 的 CommandReceipt；随后根 Journal 前进至 `domain_committed` 和 `completed`。这两个事务之间没有跨事务原子性承诺。

根 payload hash 覆盖 projectId、Document ID、expectedRevision、创建/替换目标、对象业务内容、文件名（`null` 与缺字段不同）、MIME、Mock 标记、字节大小和 Blob SHA-256；排除服务端分配的 IDs、时间、锁句柄和 Blob 对象身份。相同 key 与 hash 返回原 MaterialRef/CanvasObject；相同 key 不同文件名、字节、Document、revision 或对象内容返回 `IDEMPOTENCY_CONFLICT`。素材阶段与 Canvas 提交分别使用根操作下的稳定 `subOperationIds.materialStage`、`subOperationIds.canvasCommit`，重试不可重新分配。

刷新恢复先按 operationId 查询根 Journal，验证素材阶段收据、metadata 与 Blob SHA-256，再幂等提交 Canvas 关联。阶段收据或素材缺失/损坏时保留 Journal 和诊断信息，返回 `RECOVERY_REQUIRED` / `MATERIAL_MISSING` / `CORRUPT_DATA`，不得创建新的素材或对象来“修复”。Canvas revision 冲突时不覆盖当前文档，保留 staged 素材与 prepared 日志；只有显式 abort 且没有 Canvas 领域收据时可终止。未完成根操作会保护其 staged 素材；aborted 操作的素材只在正式引用检查确认无 Canvas/Asset/Review/其他未终结操作引用后才允许经 `deleteTemporary` 清理。完成操作仍由 Canvas 正式引用保护，删除 CanvasObject 不级联删除素材。

## 项目与画布

```ts
interface Project { id: ProjectId; name: string; currentContextId: Id; currentGameSpecId: Id | null; revision: Revision; createdAt: IsoDate; updatedAt: IsoDate }
interface ProjectContext { id: Id; projectId: ProjectId; revision: Revision; description: string; visualStyle: string; constraints: string[]; createdAt: IsoDate }
interface GameSpecification { id: Id; projectId: ProjectId; revision: Revision; goal: string; platform: string | null; engine: string | null; rules: string[]; assumptions: string[]; createdAt: IsoDate }
interface CanvasDocument { id: Id; projectId: ProjectId; revision: Revision; objectIds: Id[]; createdAt: IsoDate; updatedAt: IsoDate }
interface CanvasObject { id: Id; projectId: ProjectId; documentId: Id; kind: 'image'|'text'|'reference'|'result'; position: {x:number;y:number}; size: {width:number;height:number}; content: Json; references: {assetId?:AssetId;versionId?:VersionId;objectId?:Id}[]; source: ArtifactSource; revision: Revision }
```

对象宽高必须为正的有限数；文档和对象的 projectId 必须一致。引用指向的 Asset/Version 必须属于同项目；删除 CanvasObject 不级联删除 Asset。画布对象生成 ID 必须独立于对象名称及数组位置。image/reference/result 的 `content` 如包含素材，须通过已验证的 MaterialRef 结构引用同项目 IndexedDB 素材，不得保存 blob/data URL；Runtime UI 只持有临时预览地址。

## 资产与版本

```ts
interface Asset { id: AssetId; projectId: ProjectId; name: string; description: string; tags: string[]; deletedAt: IsoDate|null; type: string; specificationId: SpecId; currentVersionId: VersionId; source: ArtifactSource; revision: Revision; createdAt: IsoDate; updatedAt: IsoDate }
interface AssetSpecification { id: SpecId; projectId: ProjectId; assetId: AssetId; revision: Revision; usage: string; visualStyle: string; target: {width:number|null;height:number|null;format:string|null;engine:string|null}; constraints: string[]; referenceAssetIds: AssetId[]; createdAt: IsoDate; updatedAt: IsoDate }
type AssetVersion = DeepReadonly<{ id:VersionId; projectId:ProjectId; assetId:AssetId; versionNumber:number; parentVersionId:VersionId|null; restoredFromVersionId:VersionId|null; specificationSnapshot:AssetSpecification; material:MaterialRef; actualMetadata:ActualMetadata; source:ArtifactSource; changeNote:string; createdAt:IsoDate }>;
type AssetOperationReceipt = DeepReadonly<{ operationId:Id; projectId:ProjectId; operationName:'create'|'update_specification'|'update_metadata'|'trash'|'restore_asset'|'append_version'|'select_current'|'restore'|'review_output'; idempotencyKey:string; payloadHash:string; assetId:AssetId; outputVersionId:VersionId|null; resultSnapshot:Json; committedAt:IsoDate }>;
```

新 Asset 与其初始 Specification、Version 由 AssetService 的一个命令建立；同域提交必须全部成功或不生效。规范和实际元数据的宽/高与文件大小如非 null 必须是正整数，目标尺寸不能填充未知实际尺寸。`versionNumber` 是从 1 开始的整数序号，在 Asset 内唯一且递增；新版本显示标签依序为 V1.0、V1.1、V1.2……，序号 11 显示 V1.10，标签不是浮点数；旧界面 `v01/v02` 是历史展示别名，不重写旧记录。`parentVersionId` 同资产且指向较早版本；Version 的全部字段不可变。普通规范编辑只改变规范 revision。恢复历史版本追加 Version：parent 和 restoredFrom 指向被恢复版本，复制该版本素材、实际元数据和规范快照，记录新的来源/时间，再将 currentVersionId 指向新版本；不能改写旧版本。选择历史 current 仅修改 Asset 指针，不创建或删除版本。审核及生产状态由 Review/生命周期投影提供，不写入 Version 内容。

AssetOperationReceipt 是资产侧不可变收据，按 projectId + operationId 唯一，也按 projectId + operationName + idempotencyKey 唯一；版本、资产指针及收据在 AssetRepository 同一原子提交。`outputVersionId` 对创建、追加、恢复和审核输出必填，对仅修改规范或 current 指针为 null；`resultSnapshot` 保存可序列化的原始业务返回值，以便后续资产变化后仍能重放同一个结果。收据在资产和版本生命周期内保留，不得修改或删除。

## 任务与执行

```ts
interface Task { id: TaskId; projectId: ProjectId; initiator: 'user'|'canvas'|'editor'|'workflow'; intent: string; source: ArtifactSource; creationContextSnapshot: DeepReadonly<ExecutionContextSnapshot>; planId: Id; runIds: RunId[]; latestRunId: RunId|null; createdAt: IsoDate; updatedAt: IsoDate }
interface AgentPlan { id: Id; taskId: TaskId; projectId: ProjectId; revision: Revision; steps: {id:Id;title:string}[]; workflowSelection: WorkflowDefinition|null; status: 'draft'|'awaiting_confirmation'|'confirmed'|'cancelled'; confirmation: {actorId:Id;at:IsoDate}|null; createdAt: IsoDate }
interface ExecutionContextSnapshot { id: Id; projectId: ProjectId; project: Project; context: ProjectContext; gameSpecification: GameSpecification|null; assets: {asset:Asset;specification:AssetSpecification;version:AssetVersion}[]; capturedAt: IsoDate; canvasSource?: DeepReadonly<{object: CanvasObject; capturedAt: IsoDate}> }
interface TaskStep { id:Id; runId:RunId; sequence:number; title:string; status:'pending'|'running'|'awaiting_approval'|'succeeded'|'failed'|'cancelled'; inputRefs:ArtifactRef[]; outputRefs:ArtifactRef[]; error:string|null }
interface RunLog { id:Id; runId:RunId; at:IsoDate; message:string; level:'info'|'warning'|'error' }
interface TaskRun { id: RunId; taskId: TaskId; projectId: ProjectId; runNumber: number; status: RunStatus; planSnapshot: DeepReadonly<AgentPlan>; contextSnapshot: DeepReadonly<ExecutionContextSnapshot>; steps:TaskStep[]; logs:RunLog[]; workflowExecutionIds: Id[]; budgetSnapshot: DeepReadonly<Json>; artifactRefs: ArtifactRef[]; createdAt: IsoDate; startedAt: IsoDate|null; completedAt: IsoDate|null; error: string|null }
type RunStatus = 'pending'|'planning'|'awaiting_approval'|'running'|'paused'|'succeeded'|'failed'|'cancelled';
```

Task 是目标；一个 Task 可有零或多个 Run。`runNumber` 在 Task 内唯一递增；`latestRunId` 指向最后创建的 Run，与当前选中的历史 Run 无关。Task 状态按 [状态规则](./11-state-transition-rules.md) 从业务阶段和最新有效 Run 计算。AgentPlan 的确认在创建 Run 前记录，不以没有 Run 的 ReviewRecord 冒充；执行期间人工审核另建 ReviewRecord。Task 保存创建时上下文快照；每次 Run 开始必须有独立冻结的完整执行上下文及确认计划快照。计划预选 Workflow 时保存 definition 快照，直接执行为 null；若运行后通过高级入口选择 Workflow，Task 经其 Run → WorkflowExecution 查看执行时 definition 快照，不追写或改造已确认的历史计划。

## Workflow 与 Review

```ts
type WorkflowDefinition = DeepReadonly<{ id: Id; projectId: ProjectId; revision: Revision; name: string; nodes: {id:Id;type:string;parameters:Json}[]; edges: {id:Id;from:Id;to:Id}[]; createdAt: IsoDate }>;
type WorkflowStatus = 'pending'|'running'|'paused'|'awaiting_review'|'needs_revision'|'succeeded'|'failed'|'cancelled';
interface WorkflowExecution { id: Id; projectId: ProjectId; taskRunId: RunId; workflowDefinitionId: Id; workflowRevision: Revision; definitionSnapshot: WorkflowDefinition; contextSnapshot: DeepReadonly<ExecutionContextSnapshot>; nodeRuns: WorkflowNodeRun[]; status: WorkflowStatus; createdAt: IsoDate; completedAt: IsoDate|null }
interface WorkflowNodeRun { id: Id; executionId: Id; nodeId: Id; status: 'pending'|'running'|'awaiting_review'|'succeeded'|'failed'|'cancelled'; attempts: number; inputRefs: Id[]; outputRefs: Id[]; error: string|null }
interface ReviewRecord { id: Id; projectId: ProjectId; taskRunId: RunId; workflowExecutionId: Id|null; nodeRunId: Id|null; targetAssetId: AssetId|null; targetVersionId: VersionId|null; status: 'open'|'committing'|'approved'|'changes_requested'|'rejected'|'cancelled'; createdAt: IsoDate }
interface ApprovalAction { readonly id: Id; readonly reviewId: Id; readonly projectId: ProjectId; readonly taskRunId: RunId; readonly idempotencyKey: string; readonly decision: 'approve'|'request_changes'|'reject'; readonly actorId: Id; readonly comment: string; readonly createdAt: IsoDate; readonly outputVersionId: VersionId|null }
```

WorkflowDefinition 属项目；跨项目模板以复制到项目的 Definition 使用。每个 WorkflowExecution 归属一个 TaskRun；TaskRun 的 execution 数可以为零，当前 Mock 契约允许同一 Run 历史上有多个 execution，但同一时刻最多一个未终结 execution，避免父状态冲突；并行编排留待后续修订。Definition revision 与 execution snapshot 分离，节点依赖需无环。每个 WorkflowNodeRun 表示一次尝试，`attempts` 为该 node 的正整数尝试序号；重试/重新生成追加新 NodeRun ID，不覆盖旧尝试输入、输出与结果。Review 必须关联 TaskRun；若填写 nodeRunId，必须同时填写 executionId 且节点属于该 execution。targetAssetId 与 targetVersionId 要么同时为空，要么同属目标项目且版本属于资产。一个 Review 仅产生一个最终 Action；变更请求后重新生成需要新的 ReviewRecord。Action 不可变；批准结果和输出版本通过持久化命令 ID 实现可恢复幂等。

## 扩展接口边界

ToolInvocation、SkillInvocation、ModelInvocation、BuildRun、ValidationRun 后续实现时须带 `id/projectId/taskRunId/status`、版本、输入输出引用、时间和错误；模型调用另记 provider/model/version、计量单位/用量、预算与重试。当前不要求实现真实模型、Worker 或 Build 服务。

旧字段和现有代码的映射、无法安全迁移的情况详见 [跨域关系与兼容](./12-cross-domain-relationships.md)。

## H1 Export 领域契约（Approved，2026-11-09）

Export 是独立的项目级交付聚合，不是 TaskRun、BuildRun 或审核结果。支持单个正式版本原素材文件导出，以及一个或多个指定版本的 ZIP + manifest 批量导出；无引擎构建或素材转换。垃圾箱资产禁止新建导出。允许任意正式版本；审核状态只捕获、不修改，也不使用旧 checked 标记作为资格。

```ts
type ExportFormat = 'original' | 'zip';
type ExportStatus = 'prepared' | 'generating' | 'ready' | 'failed';
type ExportRequest = Command & {format:ExportFormat;sources:readonly {assetId:AssetId;assetVersionId:VersionId}[]};
type ExportSourceSnapshot = DeepReadonly<{
  asset:Asset;version:AssetVersion;material:MaterialMetadata;
  reviews:{review:ReviewRecord;actions:ApprovalAction[]}[];
  canvasSource:ExecutionContextSnapshot['canvasSource'] | null;
}>;
type ExportFileMetadata = DeepReadonly<{
  id:Id;projectId:ProjectId;fileName:string;mediaType:string;
  sizeBytes:number;sha256:string;createdAt:IsoDate;
}>;
type ExportFailure = Readonly<{code:ContractErrorCode;message:string;retryable:boolean;operationId:Id}>;
type ExportRecord = {
  readonly id:Id;readonly projectId:ProjectId;revision:Revision;
  readonly actorId:Id;readonly idempotencyKey:string;readonly payloadHash:string;
  readonly format:ExportFormat;readonly sourceSnapshot:readonly ExportSourceSnapshot[];
  status:ExportStatus;file:ExportFileMetadata|null;failure:ExportFailure|null;
  readonly createdAt:IsoDate;updatedAt:IsoDate;
};
```

请求去重并按 assetId / assetVersionId 稳定排序后参与 payloadHash。original 必须恰好一个来源，zip 至少一个。来源必须同项目、版本属于资产、资产不在垃圾箱；新命令不得用历史快照代替有效实体检查。快照在 create 时冻结；后续元数据、当前版本、审核或 Canvas 修改/删除不改变快照。缺失历史信息保留 null，不伪造来源。

ready 要求 file 非 null 且可校验；其余状态 file 为 null；failed 必须有 failure，其余状态 failure 为 null。文件 metadata 和 Blob 是同一个 export_files 记录，属于当前项目并关联同一 ExportRecord。文件 ID 使用正式 export_file namespace。文件提交后不可原地覆盖；ready 重放复用原文件。

历史 ExportRecord、来源快照和已生成文件保留，不因来源永久删除而级联删除；H1 无自动过期和历史删除。IndexedDB 被清除或逐出时返回明确错误，不能保证永久可用。下载触发不等于浏览器落盘完成，下载反馈不属于 ExportStatus。
