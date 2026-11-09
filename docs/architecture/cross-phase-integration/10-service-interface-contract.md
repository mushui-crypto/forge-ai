# P04.5-A｜Service / Repository 接口契约 v1

状态：P04.5-A、C2 与 H1 用户批准的 addendum 已冻结；代码块为规范，不代表 API 均已实现。实体类型来自 [领域契约](./09-final-domain-contract.md)，状态和迁移分别见 [状态规则](./11-state-transition-rules.md) 与 [关系/兼容](./12-cross-domain-relationships.md)。全部接口为前端 Mock 可实现的异步边界；未来适配数据库不改变业务语义。

## 公共结果、错误与命令

```ts
type ContractErrorCode =
  | 'NOT_FOUND' | 'PROJECT_MISMATCH' | 'VALIDATION_ERROR'
  | 'INVALID_TRANSITION' | 'VERSION_IMMUTABLE' | 'REVISION_CONFLICT'
  | 'IDEMPOTENCY_CONFLICT' | 'APPROVAL_REQUIRED' | 'DEPENDENCY_INVALID'
  | 'UNSUPPORTED_SCHEMA' | 'CORRUPT_DATA' | 'MIGRATION_CONFLICT'
  | 'STORAGE_UNAVAILABLE' | 'MATERIAL_MISSING' | 'MATERIAL_REFERENCED'
  | 'ID_ALLOCATION_FAILED' | 'ID_COLLISION' | 'LOCK_UNAVAILABLE' | 'LOCK_TIMEOUT' | 'LOCK_LOST'
  | 'READ_ONLY' | 'RECOVERY_REQUIRED';
type ContractError = { code: ContractErrorCode; message: string; retryable: boolean; entityId?: Id; recoveryId?: Id };
type Result<T> = { ok: true; value: T } | { ok: false; error: ContractError };
type AsyncResult<T> = Promise<Result<T>>;
type Scope = { projectId: ProjectId };
type GlobalCommand = { idempotencyKey:string; actorId:Id };
type Command = Scope & { idempotencyKey: string; actorId: Id };
type Expected = { expectedRevision: Revision };
type Page<T> = { items: T[]; nextCursor: string|null };
type Commit<T> = { state: 'committed'; value: T } | { state: 'pending_recovery'; operationId: Id };
```

所有公共方法返回 `Result`，无业务异常穿透；开发错误可在边界被转换为 `VALIDATION_ERROR`。除全局项目列表、新建项目、全局 ID 分配外，projectId 是必填作用域；资源存在但属于其他项目统一返回 `PROJECT_MISMATCH`，不得泄漏数据内容。ProjectService.create 自行调用 IdGenerator，不能由 UI 直接分配或使用时间戳。所有写命令要求稳定 `idempotencyKey` 和 actor；唯一命名空间是 `(projectId 或 global, Service, operationName, key)`：同 key、同语义参数返回原结果（包括原 ID），不同参数返回 `IDEMPOTENCY_CONFLICT`，跨聚合也必须检测。payloadHash 对包含 scope、操作名、actor 和所有业务输入的规范化内容计算，Blob 用字节 SHA-256、大小及类型；键排序固定、null 与缺省区分，排除服务端生成 ID/时间/锁句柄，避免对象字段顺序及重试时间造成误判。历史映射命令同样检查参数冲突。

语义输入的作用域和基本格式/权限检查、获取锁均在预留 key 前完成；这之前被拒绝的输入及锁不可用/超时不会写入任何幂等记录，客户端变更参数应使用新 key。一旦 journal prepared 或同事务收据提交成功，key 被持久绑定 payloadHash；终止的命令保留终止结果，相同参数重放返回同一终止结果，不同参数报冲突。涉及既有可变实体的命令要求 expectedRevision，冲突不写领域数据；不可变记录不提供 update/delete。每个域操作在权威数据同域原子提交时同时保存不可变 CommandReceipt；域外使用 ProjectCommandOperation 日志和可恢复查询（见下）。执行中断后，`AsyncResult<T>` 写命令返回 `RECOVERY_REQUIRED` 并带 `recoveryId`；返回 `Commit<T>` 的命令可返回 `pending_recovery`。成功只在相应提交和必要的跨域步骤完成后返回；重复失败按 `retryable` 指导。禁止靠重新分配 ID 或放宽参数比较来通过重试。

## IdGenerator 与 MaterialStorage

```ts
type IdNamespace = 'project'|'context'|'game_specification'|'canvas_document'|'canvas_object'|'asset'|'asset_specification'|'asset_version'|'material'|'task'|'task_run'|'plan'|'plan_step'|'workflow_definition'|'workflow_node'|'workflow_edge'|'workflow_execution'|'workflow_node_run'|'review'|'approval'|'operation'|'step'|'log'|'snapshot'|'artifact'|'export'|'export_file';
type GlobalScope = {kind:'global'};
type ProjectScope = {kind:'project';projectId:ProjectId};
type IdScope = GlobalScope | ProjectScope;
type LegacyId = {kind:'string';value:string} | {kind:'number';value:number};
interface IdGenerator {
  candidate(q:{namespace:IdNamespace}): Result<Id>; // 只在内存生成 UUID 候选
  allocate(c:{scope:IdScope;namespace:IdNamespace;candidate:Id;idempotencyKey:string;payloadHash:string;actorId:Id}): AsyncResult<{id:Id}>;
  isAllocated(q:{scope:IdScope;namespace:IdNamespace;id:Id}): AsyncResult<boolean>;
  lookupAllocation(q:{scope:IdScope;namespace:IdNamespace;idempotencyKey:string;actorId:Id}): AsyncResult<{id:Id;payloadHash:string}|null>;
  mapLegacy(c:{scope:IdScope;namespace:IdNamespace;legacyId:LegacyId;rawSnapshotRef:Id;idempotencyKey:string;payloadHash:string;actorId:Id}): AsyncResult<{id:Id}>;
  lookupLegacy(q:{scope:IdScope;namespace:IdNamespace;legacyId:LegacyId}): AsyncResult<Id|null>;
}
type MaterialSaved = {ref:MaterialRef;metadata:MaterialMetadata};
type MaterialPinReceipt = {readonly projectId:ProjectId;readonly operationId:Id;readonly materialId:Id;readonly idempotencyKey:string;readonly payloadHash:string;readonly committedAt:IsoDate};
type MaterialStageReceipt = DeepReadonly<{projectId:ProjectId;rootOperationId:Id;subOperationId:Id;materialId:Id;idempotencyKey:string;payloadHash:string;committedAt:IsoDate}>;
type PreparedMaterialStage = {bytes:Blob;saved:MaterialSaved;receipt:MaterialStageReceipt;commandKey:string}; // 仅内存事务输入，不得写进 JSON Journal
type CanvasMaterialObjectDraft = Omit<CanvasObject,'id'|'projectId'|'documentId'|'revision'>;
type CanvasMaterialImportInput = DeepReadonly<{schemaVersion:1;documentId:Id;expectedRevision:Revision;mode:'create'|'replace';objectId:Id;object:CanvasObject;materialRef:MaterialRef;fileName:string|null;mediaType:string|null;sizeBytes:number;sha256:string;mock:boolean;subOperationIds:{materialStage:Id;canvasCommit:Id}}>;
type CanvasMaterialImportResult = {document:CanvasDocument;objects:CanvasObject[];object:CanvasObject;material:MaterialRef;operationId:Id};
interface MaterialStorage {
  save(c:Command & {bytes:Blob;fileName:string|null;mediaType:string|null;mock:boolean}): AsyncResult<MaterialSaved>;
  prepareCanvasImportStage(c:Command & {bytes:Blob;fileName:string|null;mediaType:string|null;mock:boolean;ref:MaterialRef;rootOperationId:Id;subOperationId:Id;idempotencyKey:string}): AsyncResult<PreparedMaterialStage>; // 验证并准备事务输入，不写入
  getCanvasImportStage(q:Scope & {operationId:Id;subOperationId:Id;materialId:Id}): AsyncResult<{saved:MaterialSaved;receipt:MaterialStageReceipt}>;
  get(q:Scope & {ref:MaterialRef}): AsyncResult<Blob>;
  exists(q:Scope & {ref:MaterialRef}): AsyncResult<boolean>;
  getMetadata(q:Scope & {ref:MaterialRef}): AsyncResult<MaterialMetadata>;
  pin(c:Command & {ref:MaterialRef;operationId:Id}): AsyncResult<{metadata:MaterialMetadata;receipt:MaterialPinReceipt}>; // 内部恢复命令
  getPinReceipt(q:Scope & {operationId:Id;materialId:Id}): AsyncResult<MaterialPinReceipt|null>;
  deleteTemporary(c:Command & {ref:MaterialRef}): AsyncResult<{deleted:boolean}>;
}
```

所有 Service 使用 IdGenerator。`candidate` 使用 `crypto.randomUUID()` 生成 UUID v4：material 的 ID 为 UUID 原文，其他新实体为 `<namespace>-<uuid>`；仅生成候选，不写入、不承诺已保留。`allocate` 在适当锁内将候选、作用域、命令幂等键、根命令 payloadHash 与碰撞检查结果写入统一 ID 注册表；注册表在 IndexedDB 使用唯一索引和同一事务保存 ID 与分配收据，且检查同命名空间内现有正式 ID 和历史映射。分配键由 Service、操作名、根幂等键及稳定的实体角色组合；一条命令需多个同类 ID 时，每个角色有独立键。即使 ID 已保留而根 journal 尚未写入，重试也先比对已保存的根 payloadHash，不同输入返回 `IDEMPOTENCY_CONFLICT`。调用者在项目锁内对随机碰撞最多重新生成三次，仍冲突返回 `ID_COLLISION`；UUID 能力或注册表不可用返回 `ID_ALLOCATION_FAILED`，不得回退到时间戳或 Math.random。候选是分配器内部生成的实现细节，不纳入语义 payloadHash；保留成功后相同 scope/namespace/actor/key/hash 的重试即使提供新候选也返回原 ID。成功保留的 ID 即使后续业务失败也不再复用。mapLegacy 保留原类型和值及双向映射，沿用已确定的旧 ID 映射规则；映射冲突返回 `MIGRATION_CONFLICT`，不得自动改写历史 ID。

新项目尚无 projectId：ProjectService 先取得全局项目目录锁，以稳定分配键查询注册表并核对 payloadHash；若上次分配已成功则重用原 ID，否则在内存取得 candidate。再取得该 candidate 的项目锁，最后调用 allocate 保留候选并创建项目；若候选碰撞则释放项目锁、重新候选，不能在持有 ID 注册表锁时等待其他锁。这样在 ID 已保留但项目 journal 尚未建立时，刷新重试可通过 `lookupAllocation` 找回原 ID 和输入 hash。已有项目的命令先取得项目锁再短暂取得 ID 注册表锁；所有调用遵循此顺序并复用锁上下文。ProjectService.create 使用 GlobalCommand，成功才返回 Project ID；创建操作的幂等记录使用 global 作用域。

MaterialStorage 在浏览器 IndexedDB 的 material blob、metadata 和命令收据对象存储中以单个事务保存字节与元数据；`save` 创建 temporary 素材，拒绝空字节，元数据的 size/hash 来自实际字节，`actual.sizeBytes` 与 sizeBytes 一致，实际宽高/格式只在可验证时填入。调用方通过 AssetService 的素材命令使用，不直接从 UI 调用存储；所有读取按 Scope 核对 URI、ID、项目与记录，Blob 读取必须核验摘要；不存在或丢失返回 `MATERIAL_MISSING`（`exists` 返回 false），项目不符返回 `PROJECT_MISMATCH`。刷新后依据稳定 URI 从 IndexedDB 获取数据，而不是保存浏览器 blob URL。

`fileName` 必须显式传入且允许 `null`；保存 payload hash 包含 `fileName`，与缺省字段不同。旧 metadata/旧 save 收据不含文件名时，兼容读取归一为 `originalFileName:null`，不得回写原记录；旧命令仅在安全验证旧 payload hash 且调用方文件名为 null 时可重放，否则冲突。

`prepareCanvasImportStage` 只由 CanvasService 的导入根命令调用；它校验 Blob、文件名、摘要和分配的 MaterialRef，返回短生命周期 `PreparedMaterialStage`，不写存储。CanvasService 随后调用 `OperationJournalRepository.prepareWithMaterialStage`，由该受 Guard 保护的单一 IndexedDB readwrite 事务提交 prepared `ProjectCommandOperation`、Blob、Metadata、MaterialStageReceipt 和素材保存幂等收据；事务成功后同时可见，失败时均不生效。该专用 prepare 方法是 Canvas 素材导入根 Journal 的唯一创建入口。JSON Journal 仅保存 MaterialRef、摘要、metadata 摘要及稳定子操作 ID，不含 Blob。`getCanvasImportStage` 只读验证 root、receipt、metadata、projectId 和字节摘要，不重新分配素材。

`pin` 只由 AssetService/恢复协调器调用，带原业务 operationId；以 `(projectId, operationId, materialId)` 为唯一键，在同一 IndexedDB 事务持久化不可逆 pinned 标记及 MaterialPinReceipt。同键、同 idempotencyKey、同 hash 返回原收据，键或 hash 不同报 `IDEMPOTENCY_CONFLICT`；恢复经 getPinReceipt 查询。随后提交引用素材的正式 AssetVersion，保证崩溃不会将已引用素材当作临时文件删除。素材 pin 和 AssetRepository 不同存储的写入由 ProjectCommandOperation/ReviewOperation 日志恢复：先 journal，后 pin，再提交 Version + AssetOperationReceipt；失败时保留 pinned 素材并可恢复，不声称跨存储原子。`deleteTemporary` 在项目锁内检查记录仍为 temporary，且无正式 AssetVersion、Canvas 或未终结 Operation 引用；否则返回 `MATERIAL_REFERENCED`，不能删除 pinned 素材。删除与不可变删除命令收据在 IndexedDB 同事务写入；同 key 重放返回原 `{deleted}`，新 key 对已不存在的素材返回 `{deleted:false}`。Blob 存储/清除/逐出或校验失败暴露错误，不推断素材已存在。已引用素材、pin 及收据不能由普通清理删除。

### Canvas 来源快照

`ExecutionContextSnapshot.canvasSource` 可选，其类型为 `DeepReadonly<{object: CanvasObject; capturedAt: IsoDate}>`。创建任务时，若 source 同时指定 Canvas Document 和 Object，TaskService 在项目锁内读取正式对象并捕获快照；Task 和 TaskRun 查询返回各自保存的快照。TaskService 启动或重试 Run 时从 Task 创建快照继承该字段，不采用调用方提供的来源快照。已有快照不可更改；无快照的历史记录保持缺失。

## Service：输入、输出与边界

### D1 资产生命周期补充

AssetService 负责元数据更新、移入垃圾箱、恢复和永久删除；所有命令携带项目作用域、预期 revision 与幂等键，使用项目锁、Guard、Journal 和收据。永久删除必须在正式引用检查和活动操作检查后执行，删除资产聚合及版本时与独立持久化的删除收据原子提交；跨存储素材清理由 Journal 向前恢复，缺少可信检查时拒绝清理。列表按正常/垃圾箱明确筛选；旧正式资产缺少 description/tags/deletedAt 时只读归一为空字符串、空数组和 null。

```ts
type ContextInput = Pick<ProjectContext,'description'|'visualStyle'|'constraints'>;
type GameSpecInput = Pick<GameSpecification,'goal'|'platform'|'engine'|'rules'|'assumptions'>;
type SpecInput = Pick<AssetSpecification,'usage'|'visualStyle'|'target'|'constraints'|'referenceAssetIds'>;
type CanvasChange = { upsert: CanvasObject[]; removeObjectIds: Id[] };
type AssetCreated = { asset: Asset; specification: AssetSpecification; version: AssetVersion };
type Comparison = { left: AssetVersion; right: AssetVersion };
type ReviewCommit = Commit<{ review: ReviewRecord; action: ApprovalAction; outputVersion: AssetVersion|null }>;

interface ProjectService {
  create(c: GlobalCommand & { name:string; context:ContextInput; gameSpec:GameSpecInput|null }): AsyncResult<{project:Project;context:ProjectContext;gameSpec:GameSpecification|null}>;
  list(q:{cursor?:string}): AsyncResult<Page<Project>>;
  get(q: Scope): AsyncResult<{project:Project;context:ProjectContext;gameSpec:GameSpecification|null}>;
  updateContext(c: Command & Expected & { context:ContextInput }): AsyncResult<{project:Project;context:ProjectContext}>;
  updateGameSpecification(c: Command & Expected & { gameSpec:GameSpecInput }): AsyncResult<{project:Project;gameSpec:GameSpecification}>;
}
interface CanvasService {
  create(c:Command): AsyncResult<CanvasDocument>;
  get(q: Scope & {documentId:Id}): AsyncResult<{document:CanvasDocument;objects:CanvasObject[]}>;
  apply(c: Command & Expected & {documentId:Id;change:CanvasChange}): AsyncResult<{document:CanvasDocument;objects:CanvasObject[]}>;
  importMaterial(c:Command & Expected & {documentId:Id;mode:'create'|'replace';objectId:Id|null;object:CanvasMaterialObjectDraft;bytes:Blob;fileName:string|null;mediaType:string|null;mock:boolean}): AsyncResult<CanvasMaterialImportResult>;
  recoverMaterialImport(c:Scope & {operationId:Id}): AsyncResult<CanvasMaterialImportResult>; // OperationRecoveryService 受控调用
  resolveMaterialReferences(q:Scope & {documentId:Id}): AsyncResult<Record<Id,Blob>>;
}
interface AssetService {
  list(q:Scope & {cursor?:string}): AsyncResult<Page<Asset>>;
  saveMaterial(c:Command & {bytes:Blob;fileName:string|null;mediaType:string|null;mock:boolean}): AsyncResult<MaterialSaved>;
  getMaterial(q:Scope & {ref:MaterialRef}): AsyncResult<Blob>;
  materialExists(q:Scope & {ref:MaterialRef}): AsyncResult<boolean>;
  getMaterialMetadata(q:Scope & {ref:MaterialRef}): AsyncResult<MaterialMetadata>;
  deleteTemporaryMaterial(c:Command & {ref:MaterialRef}): AsyncResult<{deleted:boolean}>;
  get(q: Scope & {assetId:AssetId}): AsyncResult<{asset:Asset;specification:AssetSpecification;versions:AssetVersion[]}>;
  create(c: Command & {name:string;type:string;spec:SpecInput;material:MaterialRef;actual:ActualMetadata;source:ArtifactSource;independent:boolean;existingAssetId:AssetId|null}): AsyncResult<AssetCreated>;
  updateSpecification(c: Command & Expected & {assetId:AssetId;spec:SpecInput}): AsyncResult<AssetSpecification>;
  appendVersion(c: Command & Expected & {assetId:AssetId;parentVersionId:VersionId;material:MaterialRef;actual:ActualMetadata;source:ArtifactSource;changeNote:string}): AsyncResult<{asset:Asset;version:AssetVersion}>;
  selectCurrent(c: Command & Expected & {assetId:AssetId;versionId:VersionId}): AsyncResult<Asset>;
  restore(c: Command & Expected & {assetId:AssetId;versionId:VersionId;source:ArtifactSource;changeNote:string}): AsyncResult<{asset:Asset;version:AssetVersion}>;
  compare(q: Scope & {assetId:AssetId;left:VersionId;right:VersionId}): AsyncResult<Comparison>;
  commitReviewOutput(c:Command & {operationId:Id}): AsyncResult<{asset:Asset;version:AssetVersion}>; // 仅 ReviewService 调用
}
interface TaskService {
  list(q:Scope & {cursor?:string}): AsyncResult<Page<Task>>;
  create(c: Command & {intent:string;initiator:Task['initiator'];source:ArtifactSource;context:ExecutionContextSnapshot}): AsyncResult<{task:Task;plan:AgentPlan}>;
  get(q: Scope & {taskId:TaskId}): AsyncResult<{task:Task;plan:AgentPlan;runs:TaskRun[]}>;
  updatePlan(c: Command & Expected & {taskId:TaskId;steps:AgentPlan['steps'];workflowSelection:{definitionId:Id;revision:Revision}|null}): AsyncResult<AgentPlan>;
  confirmPlan(c: Command & Expected & {taskId:TaskId}): AsyncResult<AgentPlan>;
  cancelPlan(c: Command & Expected & {taskId:TaskId}): AsyncResult<AgentPlan>;
  startRun(c: Command & {taskId:TaskId;confirmedPlanRevision:Revision;context:ExecutionContextSnapshot;budget:Json}): AsyncResult<TaskRun>;
  controlRun(c: Command & {runId:RunId;expectedStatus:RunStatus;action:'pause'|'resume'|'cancel'}): AsyncResult<TaskRun>;
  recordStep(c:Command & {runId:RunId;stepId:Id;expectedStatus:TaskStep['status'];status:TaskStep['status'];outputRefs:ArtifactRef[];error:string|null;log:string}): AsyncResult<TaskRun>; // 仅受控 Mock Runtime 调用
  finishRun(c:Command & {runId:RunId;outcome:'succeeded'|'failed';error:string|null}): AsyncResult<TaskRun>; // 仅受控 Mock Runtime 调用
  retry(c: Command & {runId:RunId;context:ExecutionContextSnapshot;budget:Json}): AsyncResult<TaskRun>;
}
interface AgentService {
  captureContext(q: Scope & {assetVersionIds:VersionId[]}): AsyncResult<ExecutionContextSnapshot>;
  createTask(c: Command & {intent:string;initiator:Task['initiator'];source:ArtifactSource;assetVersionIds:VersionId[]}): AsyncResult<{task:Task;plan:AgentPlan}>;
  plan(c: Command & {taskId:TaskId;context:ExecutionContextSnapshot}): AsyncResult<AgentPlan>;
  startConfirmed(c: Command & {taskId:TaskId;confirmedPlanRevision:Revision;assetVersionIds:VersionId[];budget:Json}): AsyncResult<TaskRun>;
}
interface WorkflowService {
  createDefinition(c:Command & {name:string;nodes:WorkflowDefinition['nodes'];edges:WorkflowDefinition['edges']}): AsyncResult<WorkflowDefinition>;
  getDefinition(q: Scope & {definitionId:Id;revision:Revision}): AsyncResult<WorkflowDefinition>;
  getExecution(q:Scope & {executionId:Id}): AsyncResult<WorkflowExecution>;
  saveDefinition(c: Command & Expected & {definition:WorkflowDefinition}): AsyncResult<WorkflowDefinition>;
  start(c: Command & {runId:RunId;definitionId:Id;revision:Revision}): AsyncResult<Commit<WorkflowExecution>>;
  recoverStart(c:Command & {operationId:Id}): AsyncResult<Commit<WorkflowExecution>>;
  advanceNode(c:Command & {executionId:Id;nodeRunId:Id;expectedStatus:WorkflowNodeRun['status'];status:WorkflowNodeRun['status'];outputRefs:Id[];error:string|null}): AsyncResult<Commit<WorkflowExecution>>; // 仅受控 Mock Runtime 调用
  control(c: Command & {executionId:Id;expectedStatus:WorkflowStatus;action:'pause'|'resume'|'cancel'|'regenerate'}): AsyncResult<Commit<WorkflowExecution>>;
  recoverTransition(c:Command & {operationId:Id}): AsyncResult<Commit<WorkflowExecution>>;
}
interface ReviewService {
  open(c: Command & {runId:RunId;workflowExecutionId:Id|null;nodeRunId:Id|null;targetAssetId:AssetId|null;targetVersionId:VersionId|null}): AsyncResult<ReviewRecord>;
  decide(c: Command & {reviewId:Id;decision:'approve'|'request_changes'|'reject';comment:string;output: {material:MaterialRef;actual:ActualMetadata;changeNote:string}|null}): AsyncResult<ReviewCommit>;
  recover(c: Command & {operationId:Id}): AsyncResult<ReviewCommit>;
  get(q: Scope & {reviewId:Id}): AsyncResult<{review:ReviewRecord;actions:ApprovalAction[]}>;
}
```

`CanvasService.importMaterial` 是上传并关联素材的唯一页面入口；UI 传入 Blob、已确认文件名（未知为 `null`）、当前 Document revision 和新增/替换对象意图，不直接调用 AssetService.saveMaterial、MaterialStorage、Repository 或 IndexedDB。Service 验证项目锁、Document revision、文件和目标对象，再分配根 ID、素材 ID、必要的 CanvasObject ID 与稳定 `subOperationIds.materialStage/canvasCommit`。`CanvasMaterialImportInput` 是可序列化重放输入；根 payload hash 覆盖文件字节 SHA-256、大小、MIME、filename（null 与缺省不同）、Mock、项目、Document、expectedRevision、对象和替换目标，不含分配 ID/时间/Blob 身份。同 key 同 hash 返回原结果，不同输入返回 `IDEMPOTENCY_CONFLICT`。

`OperationJournalRepository.prepareWithMaterialStage` 校验 ProjectCommandOperation 作用域、目标、ID 分配和阶段收据，并在单一事务同时写 prepared Journal 与现有 MaterialStorage stores 中的 staged Blob、metadata、阶段收据/命令收据；不创建新数据库或素材存储。CanvasService 随后用**同一个根 operationId**调用 CanvasRepository，写 CanvasObject 的正式 MaterialRef 与 CommandReceipt；Canvas 提交是第二个事务，不宣称和暂存事务原子。成功后依序 `prepared → domain_committed → completed`。刷新后 `OperationRecoveryService` 调 `CanvasService.recoverMaterialImport`，按 operationId、stage receipt 和固定子操作 ID校验素材字节及 SHA，再幂等提交 Canvas 关联。不得重新分配素材/对象 ID，不得以新的 key 覆盖 pending 操作。

若暂存事务失败，不存在半条 Journal 或孤立 Blob；预先成功的 ID allocation 可保留并由相同 key/hash 重用。若 Canvas commit/recovery 失败，保留 prepared Journal、stage receipt 和素材，返回带 recoveryId 的 `RECOVERY_REQUIRED`；revision 冲突不得覆盖 Document。只允许显式 abort 且确认无 Canvas 收据后终止。未终结根操作通过 MaterialReferenceCheck 阻止 temporary cleanup；completed 素材由 Canvas 引用保护。Aborted 素材仍需完整引用检查通过后，才允许用户触发 deleteTemporary；不会自动清理。

ProjectService 持久化 Project/Context/GameSpecification；CanvasService 持久化文档与对象，删除不删 Asset；AssetService 是 Asset/Specification/Version 唯一权威写入口，create 在同一资产存储提交三者及 AssetOperationReceipt，Canvas 来源默认复用已有资产，`independent=true` 才创建独立资产。复用返回既有三者，不用新输入覆盖既有规范或版本，在同一资产聚合中只新增返回该既有 current Version ID 的收据；同一对象已有多个独立资产而 `existingAssetId=null` 时返回 `VALIDATION_ERROR`，要求调用者明确选择。传入 existingAssetId 时必须同项目且确实来自该 Canvas 对象，不能与 independent=true 同时使用。实际创建、追加、恢复及审核输出新版本前，先校验同项目 MaterialStorage 记录并通过操作日志 pin；读取失败不提交资产。复用已有资产时核对其 current Version 的素材可读，不 pin 未被采用的输入素材。传入 actual 必须与可验证的 MaterialMetadata.actual 一致；未知项保持 null，不从目标规格或输入文件名推断。Version 来源及每个参考 ID 必须通过相应 Repository 验证同项目。`updateSpecification` 的 expectedRevision 针对 Specification；Asset 命令针对 Asset；Project 命令针对 Project；Canvas 针对 Document；Plan 针对 AgentPlan；WorkflowDefinition 针对当前定义 revision。规范更新在资产聚合锁内同时递增 Specification 与 Asset revision；其他版本命令持有相同聚合锁并校验 Asset revision，避免规范与版本快照竞态。保存定义时 Service 分配下一 revision，不信任调用者指定新 revision。

TaskService 写 Task/Plan/Run；AgentService 通过服务读取并克隆真实 Mock 项目/资产数据，负责组装快照和计划，不绕过 TaskService 写执行记录。`create` 和 `startRun` 的 context 是仅供可信 AgentService 调用的内部输入，须再次校验快照的 Project/Asset/Spec/Version 归属与当前 revision；UI 不传任意伪造快照。`recordStep/finishRun/advanceNode` 只接收受控 Mock Runtime 事件；Service 校验项目、预期状态及依赖，Run 仍有待处理步骤或未终结 Workflow 时拒绝 succeeded，日志与状态同域提交。`AgentService.plan` 与 `updatePlan` 将草案置为 awaiting_confirmation，并解析所选 Definition 的固定 revision。WorkflowService 写 Definition/Execution/NodeRun，并通过 TaskService 命令登记 Run 关联；手动 Workflow 入口先创建或关联 Task/Run。ReviewService 是 Review/Action 和审批输出命令的 owner；通过 AssetService 追加 Version，而不直接写资产。所有输入的 `output=null` 表示无资产输出；需写目标 Asset 的批准必须提供输出并核验 targetVersion 与运行快照，未指定目标资产时提供 output 视为 `VALIDATION_ERROR`。

## Repository：数据访问，不承载跨域业务规则

```ts
type ReadKey = Scope & {id:Id};
type CommandReceiptFields = {operationId:Id;service:string;operationName:string;idempotencyKey:string;payloadHash:string;resultSnapshot:Json;committedAt:IsoDate};
type GlobalCommandReceipt = DeepReadonly<CommandReceiptFields & {commandScope:GlobalScope;projectId:null}>;
type ProjectCommandReceipt = DeepReadonly<CommandReceiptFields & {commandScope:ProjectScope;projectId:ProjectId}>;
type CommandReceipt = GlobalCommandReceipt | ProjectCommandReceipt;
type WriteBatch<T,R extends CommandReceipt = ProjectCommandReceipt> = Scope & {aggregateId:Id;expectedRevision:Revision|null;receipt:R;records:T[];deleteIds?:Id[]};
type ProjectDirectory = {revision:Revision;entries:{projectId:ProjectId;createOperationId:Id}[]}; // 全局索引，仅保存 ID 和创建操作引用
interface ReceiptLookupRepository<R extends CommandReceipt = ProjectCommandReceipt> { getCommandReceipt(q:Scope & {aggregateId:Id;operationId:Id}): AsyncResult<R|null> }
interface ProjectRepository extends ReceiptLookupRepository<CommandReceipt> {
  list(q:{cursor?:string}): AsyncResult<Page<Project>>;
  getDirectory(): AsyncResult<ProjectDirectory>;
  getDirectoryReceipt(q:{operationId:Id}): AsyncResult<GlobalCommandReceipt|null>;
  commitDirectory(b:{expectedRevision:Revision;directory:ProjectDirectory;receipt:GlobalCommandReceipt}): AsyncResult<Revision>;
  get(q:Scope): AsyncResult<{project:Project;context:ProjectContext;gameSpec:GameSpecification|null}>;
  commit(b:WriteBatch<Project|ProjectContext|GameSpecification,CommandReceipt>): AsyncResult<Revision>;
}
interface CanvasRepository extends ReceiptLookupRepository {
  get(q:ReadKey): AsyncResult<{document:CanvasDocument;objects:CanvasObject[]}>;
  commit(b:WriteBatch<CanvasDocument|CanvasObject>): AsyncResult<Revision>;
}
interface AssetRepository extends ReceiptLookupRepository {
  list(q:Scope & {cursor?:string}): AsyncResult<Page<Asset>>;
  get(q:Scope & {assetId:AssetId}): AsyncResult<{asset:Asset;specification:AssetSpecification;versions:AssetVersion[]}>;
  findByCanvas(q:Scope & {documentId:Id;objectId:Id}): AsyncResult<Asset[]>;
  getReceipt(q:Scope & {operationId:Id}): AsyncResult<AssetOperationReceipt>;
  findReceipt(q:Scope & {operationName:AssetOperationReceipt['operationName'];idempotencyKey:string}): AsyncResult<AssetOperationReceipt|null>;
  commit(b:WriteBatch<Asset|AssetSpecification|AssetVersion> & {assetReceipt:AssetOperationReceipt}): AsyncResult<Revision>;
}
interface TaskRepository extends ReceiptLookupRepository {
  list(q:Scope & {cursor?:string}): AsyncResult<Page<Task>>;
  get(q:Scope & {taskId:TaskId}): AsyncResult<{task:Task;plan:AgentPlan;runs:TaskRun[]}>;
  getRun(q:Scope & {runId:RunId}): AsyncResult<TaskRun>;
  commit(b:WriteBatch<Task|AgentPlan|TaskRun>): AsyncResult<Revision>;
}
interface WorkflowRepository extends ReceiptLookupRepository {
  getDefinition(q:Scope & {id:Id;revision:Revision}): AsyncResult<WorkflowDefinition>;
  getExecution(q:Scope & {id:Id}): AsyncResult<WorkflowExecution>;
  getOperation(q:Scope & {operationId:Id}): AsyncResult<WorkflowStartOperation|WorkflowTransitionOperation>;
  commit(b:WriteBatch<WorkflowDefinition|WorkflowExecution|WorkflowStartOperation|WorkflowTransitionOperation>): AsyncResult<Revision>;
}
interface ReviewRepository extends ReceiptLookupRepository {
  get(q:ReadKey): AsyncResult<{review:ReviewRecord;actions:ApprovalAction[]}>;
  getOperation(q:Scope & {operationId:Id}): AsyncResult<ReviewOpenOperation|ReviewOperation>;
  commit(b:WriteBatch<ReviewRecord|ApprovalAction|ReviewOpenOperation|ReviewOperation>): AsyncResult<Revision>;
}
type WorkflowStartOperation = {readonly id:Id;readonly projectId:ProjectId;readonly taskRunId:RunId;readonly definitionId:Id;readonly definitionRevision:Revision;readonly definitionSnapshot:WorkflowDefinition;readonly contextSnapshot:DeepReadonly<ExecutionContextSnapshot>;readonly nodeRuns:readonly DeepReadonly<WorkflowNodeRun>[];readonly idempotencyKey:string;readonly payloadHash:string;state:'prepared'|'execution_committed'|'run_linked'|'completed'|'aborted';readonly executionId:Id;readonly createdAt:IsoDate};
type WorkflowTransitionPayload =
  | {kind:'control';action:'pause'|'resume'|'cancel'|'regenerate';newNodeRuns:WorkflowNodeRun[]}
  | {kind:'node';nodeRunId:Id;expectedStatus:WorkflowNodeRun['status'];status:WorkflowNodeRun['status'];outputRefs:Id[];error:string|null}
  | {kind:'review_sync';reviewOperationId:Id};
type WorkflowTransitionOperation = {readonly id:Id;readonly projectId:ProjectId;readonly taskRunId:RunId;readonly executionId:Id;readonly idempotencyKey:string;readonly payloadHash:string;readonly from:WorkflowStatus;readonly to:WorkflowStatus;readonly payload:DeepReadonly<WorkflowTransitionPayload>;state:'prepared'|'execution_committed'|'run_synced'|'completed'|'aborted';readonly createdAt:IsoDate};
type ReviewOpenOperation = {readonly id:Id;readonly projectId:ProjectId;readonly reviewId:Id;readonly taskRunId:RunId;readonly workflowExecutionId:Id|null;readonly nodeRunId:Id|null;readonly workflowTransitionOperationId:Id|null;readonly targetAssetId:AssetId|null;readonly targetVersionId:VersionId|null;readonly idempotencyKey:string;readonly payloadHash:string;state:'prepared'|'review_created'|'execution_synced'|'completed'|'aborted';readonly createdAt:IsoDate};
type ReviewOperation = {readonly id:Id;readonly projectId:ProjectId;readonly reviewId:Id;readonly taskRunId:RunId;readonly idempotencyKey:string;readonly payloadHash:string;readonly decision:'approve'|'request_changes'|'reject';readonly actorId:Id;readonly comment:string;readonly targetAssetId:AssetId|null;readonly targetVersionId:VersionId|null;readonly expectedAssetRevision:Revision|null;readonly specificationSnapshot:DeepReadonly<AssetSpecification>|null;readonly workflowTransitionOperationId:Id|null;readonly output:DeepReadonly<{material:MaterialRef;actual:ActualMetadata;changeNote:string}>|null;state:'prepared'|'asset_committed'|'decision_recorded'|'completed'|'aborted';outputVersionId:VersionId|null;readonly createdAt:IsoDate};
type ProjectCommandOperation = {readonly id:Id;readonly targetProjectId:ProjectId;readonly service:string;readonly operationName:string;readonly actorId:Id;readonly idempotencyKey:string;readonly payloadHash:string;readonly input:DeepReadonly<Json>;readonly targets:readonly {readonly repository:'project_directory'|'project'|'canvas'|'material'|'asset'|'task'|'workflow'|'review'|'export';readonly aggregateId:Id}[];state:'prepared'|'domain_committed'|'completed'|'aborted';domainReceiptOperationId:Id|null;resultSnapshot:DeepReadonly<Json>|null;readonly createdAt:IsoDate} & (
  | {readonly commandScope:DeepReadonly<GlobalScope>;readonly projectId:null}
  | {readonly commandScope:DeepReadonly<ProjectScope>;readonly projectId:ProjectId}
);
interface OperationJournalRepository {
  get(q:{scope:IdScope;operationId:Id}): AsyncResult<ProjectCommandOperation>;
  findByKey(q:{scope:IdScope;service:string;operationName:string;idempotencyKey:string}): AsyncResult<ProjectCommandOperation|null>;
  prepare(c:{scope:IdScope;operation:ProjectCommandOperation}): AsyncResult<ProjectCommandOperation>;
  prepareWithMaterialStage(c:{scope:ProjectScope;operation:ProjectCommandOperation;stage:PreparedMaterialStage}): AsyncResult<ProjectCommandOperation>; // prepared 根 Journal + staged Blob + 收据，同一 IndexedDB 事务
  advance(c:{scope:IdScope;operationId:Id;expectedState:ProjectCommandOperation['state'];next:ProjectCommandOperation}): AsyncResult<ProjectCommandOperation>;
}
interface OperationRecoveryService {
  get(q:{scope:IdScope;operationId:Id}): AsyncResult<ProjectCommandOperation>;
  listPending(q:{scope:IdScope;cursor?:string}): AsyncResult<Page<ProjectCommandOperation>>;
  recover(c:{scope:IdScope;operationId:Id;actorId:Id;idempotencyKey:string}): AsyncResult<Commit<Json>>;
  abort(c:{scope:IdScope;operationId:Id;actorId:Id;idempotencyKey:string}): AsyncResult<Commit<{operationId:Id;state:'aborted'}>>;
}
```

收据的作用域表示**命令的幂等归属**，不是其存储位置或操作目标：global 收据的 `commandScope.kind='global'` 且 `projectId=null`；project 收据的 `projectId` 必须等于 `commandScope.projectId`。所有构造、提交、查询和恢复路径都要验证此规则，项目不匹配返回 `PROJECT_MISMATCH`，作用域形状无效返回 `VALIDATION_ERROR`，不得保存或当作有效收据返回。TypeScript 可拒绝 global 非 null 和 project null，但 `ProjectId` 是字符串别名，两个非空 ID 的值相等仍须运行时验证；不可变类型涵盖嵌套 scope 和 resultSnapshot。`resultSnapshot` 中可包含创建结果的项目 ID，这只是结果内容，不改变 global 收据归属。

`commit` 表示**单个 Repository 内的单个聚合**原子批次；records 必须属于 batch 的 project 与 aggregateId，项目级 receipt 的两个项目 ID 还必须等于 batch.projectId。唯一例外是 ProjectService.create：ProjectRepository 可在新项目聚合内保存同一 global 创建命令的收据，其 projectId 仍为 null；必须根据同 operationId 的 global journal 校验 targetProjectId、batch.projectId、聚合 ID 和新 Project.id 一致，并持有全局目录锁及目标项目锁。其他项目聚合不得接受 global 收据。`expectedRevision` 是存储聚合 revision，和 Service 对 Asset/Specification 等业务实体的 expectedRevision 各自校验；`expectedRevision=null` 只允许创建不存在的聚合。相同 operationId/receipt hash 返回原 revision/结果，参数不一致报冲突。仅新增收据的成功命令会递增存储聚合 revision，但不改变未修改实体的业务 revision。资产聚合的 Asset、Specification、Version、CommandReceipt 与 AssetOperationReceipt 写入同一原子单元；后者不可变，必须保存于 AssetRepository 的权威资产存储而非仅存在 Review 日志中。`getReceipt` 按 projectId + operationId 查询，`findReceipt` 按 projectId + operationName + idempotencyKey 查询；可在项目锁内扫描权威聚合或使用可恢复索引，不得只依赖一个会在崩溃时丢失的旁路索引。`assetReceipt.outputVersionId` 非 null 时必须属于 assetId，且与版本/素材同一次提交；AssetService 同时校验两种 receipt 的 project、key、operationName、operationId、payloadHash 和 resultSnapshot 一致，assetReceipt.projectId 还须等于 CommandReceipt 的 projectId、commandScope.projectId 和 batch.projectId。

每个领域 Repository 的 `getCommandReceipt` 在项目范围内按 operationId 查权威收据，无记录返回 null；ProjectRepository 查询新建项目聚合时可返回上述 global 创建收据，其余返回项目级收据。如同一项目一个根 operation 写入多个聚合，须按 aggregateId 分别查询，不能假定 operationId 在多个聚合中只有一条收据。ProjectDirectory 使用 `getDirectoryReceipt` 查询全局目录收据，`commitDirectory` 只接受 global 收据；两者都验证 scope 和 null 项目归属，并将 operationId 与目录条目的创建操作对应起来。所有索引必须可从权威聚合重建。ProjectRepository 将每个项目及 Context/GameSpecification 作为项目聚合，并以独立 `ProjectDirectory` 维护跨项目 ID 索引；空目录在全局锁内初始化为 revision 1。目录没有单一 projectId，目录条目携带创建 operationId，directory 写必须持有全局目录锁并原子保存目录收据。ProjectService.create 在全局目录锁及目标项目锁内依次写入 global journal prepared、项目聚合及 global 收据、目录及 global 收据、journal completed；各收据以同一根 operationId、global scope、service、operationName、key 和 payloadHash 关联，分别记录各自提交时间。`OperationRecoveryService` 逐项查收据重放并验证 journal 的 targetProjectId 和目录条目。项目记录已写但目录未写时不可列为已创建；目录已写但 journal 未完成时，Service 的 list 不返回该项目、get 返回 `RECOVERY_REQUIRED` 和 operationId，UI 可经 listPending 显示待恢复。Repository 的原始 list 仅供 Service 内部使用。项目上下文的普通修改只写对应项目聚合，不改全局目录。目录与项目聚合仍是两个写入单元，不能称作跨 key 事务。

`deleteIds` 仅供 CanvasRepository 删除该文档内对象；其他 Repository 必须拒绝，Version/ApprovalAction/Receipt/既有 WorkflowDefinition revision 禁止删除或原地修改。Repository 必须验证 schema、同域关联及 Version/Action 不可变；跨域归属由 Service 在命令时再次验证。Operation 是持久化恢复日志，保存重放所需的不可变命令输入，不能被 UI 直接更改；payloadHash 对标准化的完整语义输入计算，不能依赖对象字段顺序。

OperationJournalRepository 在同源 IndexedDB 的 journal object store 维护 `(commandScope, service, operationName, idempotencyKey)` 唯一索引及完整 ProjectCommandOperation；global 范围只用于新建项目。所有 Service 写命令先按唯一索引取得或原子写入 prepared，记录预分配的目标聚合 ID；发现同键不同 hash 立即报 `IDEMPOTENCY_CONFLICT`，然后执行域提交并把同一 operationId 的 CommandReceipt 与领域实体在同一聚合原子写入，最后登记结果快照及 completed。`advance` 仅允许合法状态前进，禁止更改原 scope、actor、输入、目标、操作名、幂等键或 payloadHash；恢复调用人必须具备当前项目操作权限，不得改写原 actor（本阶段 actor/权限为 Mock 边界）。completed 保存原成功值；aborted 的 resultSnapshot 保存可重放的类型化终止错误。资产写入还在同一提交包含 AssetOperationReceipt。这样同键用于不同聚合也不能绕开冲突检查。ID 注册表分配和 MaterialStorage.save 各自在 IndexedDB 事务内同时持久化数据与幂等收据；MaterialStorage.save 的 Blob、元数据、命令索引和 completed 记录同事务提交，事务失败无已提交素材，后续可按相同输入重试。严禁将 Blob 塞进 JSON 日志。

全局 ProjectCommandOperation 的 `projectId=null`，`targetProjectId` 是预分配的待创建项目 ID，不代表全局日志归属；项目级日志的 `projectId`、`commandScope.projectId`、`targetProjectId` 必须相等。journal 的 prepare、advance、get、findByKey 和恢复查询均校验请求 scope 与记录 scope 完全一致，以及上述项目约束；不同项目返回 `PROJECT_MISMATCH`，无效形状返回 `VALIDATION_ERROR`。advance 不得改变 projectId、targetProjectId 或 commandScope；global 恢复须校验全局创建权限及目标项目权限，不能因不存在所属 projectId 而跳过授权。

跨 Repository 或跨 IndexedDB/localStorage 操作均以同一根 operationId 持久化可重放输入/步骤；嵌套 Service 作为根操作的受控步骤，不再另建同名根 journal。需要独立 WorkflowTransitionOperation 的 Review，在 prepared 中保存由 IdGenerator 分配且可复用的 workflowTransitionOperationId；子步骤收据与根操作保持明确引用。asset 的版本创建必须 journal → pin → asset + receipt → journal completed。ProjectService、CanvasService、AssetService、TaskService、AgentService 的写命令若在这些步骤间中断，使用 OperationRecoveryService 查询/恢复；原方法以 `RECOVERY_REQUIRED` + recoveryId 返回，原 key 重试返回相同结果。TaskService.controlRun 涉及 Workflow 同步时同样使用 WorkflowTransitionOperation，不能只写 Run。WorkflowStart/Transition 和 Review 的专用恢复入口委托相同机制。WorkflowStartOperation 固定 Definition、上下文和预分配 NodeRun；`WorkflowTransitionPayload` 持久化节点、重新生成时预分配的新 NodeRun、输出引用、状态和错误，保证进度更新可重放。旧客户端未遵循 journal/锁时只允许只读，不把其写入当作已经提交。

若 prepared 阶段因 revision 冲突无法继续，用户可经 OperationRecoveryService.abort 明确终止：只有核实正式领域提交和资产收据均不存在时才可标记 aborted 并恢复 Review 为 open；原 key 以后返回原终止结果，重新审批使用新 key。已提交版本的操作只能恢复至 completed，不能通过 abort 删除版本。已 pin 但未正式引用的素材继续保留为 pinned，不作为临时文件自动删除，并列入恢复报告。WorkflowStart 若 execution 已写但 Run 先行终结，先将该 execution 标记 cancelled 并保留历史，再以恢复服务结束为 aborted；不能留下可执行的孤儿。存在未解决冲突时返回 `RECOVERY_REQUIRED`，不覆盖或猜测。

WorkflowService.start 同样跨 Workflow/Task 两个 Repository：先持久化 `WorkflowStartOperation.prepared` 和预分配 execution ID，再建立 execution，幂等登记 TaskRun 的 workflowExecutionIds，最后标记 completed；在登记前 execution 不得执行。中断返回 pending recovery，`recoverStart` 使用同 operation ID 重放；同 key 不同 payload 报冲突，不得产生孤儿执行。

WorkflowService.control 与内部节点推进需要同步 TaskRun 状态时使用 `WorkflowTransitionOperation`：先记目标状态，再提交 execution，再通过 TaskService 幂等同步 Run，最后完成日志；异常返回 pending recovery 并由 `recoverTransition` 重放。ReviewOperation 的 Run/Workflow 同步复用此机制，防止一个状态已变、另一个未变时被误认完成。

ReviewService.open 使用 ReviewOpenOperation：预分配 Review ID，先保存 prepared，再同 Review 聚合原子写 open 记录和收据，经 TaskService/WorkflowService 同步等待审核状态后标记 completed。若中断，OperationRecoveryService 依据固定 ID 重放；未完成的 open 不可被 decide，UI 显示待恢复。直接 Run 和 Workflow Node 审核都使用同一流程；旧状态不可靠时返回错误而非创建猜测关联。

## 跨域批准提交与恢复

1. ReviewService 在单写者保护下验证 Review 仍 open、Run/可选 Node 及目标 Asset/Version 同项目，从 Run 的执行快照固定目标规范与待写 Asset revision，固定输入、素材与 payload hash；持久化 `prepared`，Review 为 `committing`。需输出资产但 Run 快照缺失目标规范时停止并提示补齐，不能猜测。
2. 若需产出版本，通过 AssetService.commitReviewOutput 以**相同 operation ID**执行同域原子提交：先查询已有收据；不存在时校验 Asset revision 与 operation 固定值一致，若不同则返回冲突并保留恢复记录，不覆盖当前指针；一致才追加不可变 Version、更新 Asset 指针、保存去重收据。版本规范快照使用 operation 中固定的执行时规范，不读取后来修改的当前规范。已存在相同收据时返回相同 Version，即使该资产后来又更新；同 ID 不同 payload 报 `IDEMPOTENCY_CONFLICT`。AssetService 不信任客户端传入的批准对象：须查询权威 ReviewOperation。
3. 持久化 `asset_committed` 与版本 ID，追加 ApprovalAction、更新 Review 为 approved 并持久化 `decision_recorded`；然后通过幂等命令更新 Run/Workflow 状态，确认完成后才持久化 `completed`。无资产输出时跳过第 2 步，但仍创建 Action 和回执。
4. 任一跨 Repository 写入失败返回 `pending_recovery` 或 `RECOVERY_REQUIRED`；重启后 `recover` 用 operation ID 查询 Asset 收据，重放未完成步骤。不得用 Review 已批准或 UI toast 推断 Asset 已写入。`request_changes/reject` 不创建版本，记录 Action 后推进相应状态。

本契约的「同域原子」要求单 key 整体写入且在同源参与者之间获得可靠单写者保护；localStorage 的检查再写入不是原子 CAS。所有项目内写命令必须先取得同一个项目级 Web Lock，跨域调用复用持有的锁上下文，禁止嵌套重复取得同一锁；新建项目还需前述全局项目目录锁。支持 Web Locks 且获取成功时才允许写入。浏览器不支持时进入只读模式并明确显示“当前浏览器不支持安全写入”，所有 Service、ID 分配、素材保存、后台重放和迁移均拒绝写入，不降级为无锁写。锁获取失败/超时返回 `LOCK_UNAVAILABLE`/`LOCK_TIMEOUT`；锁丢失或释放异常返回 `LOCK_LOST`，锁外不得继续写入，包括日志与恢复状态的写入。

锁丢失前若已有提交，不声称已回滚：保留已有数据和操作 ID，提示待恢复；重新取得锁后再查询 journal 与收据并恢复，未完成时返回 `RECOVERY_REQUIRED`。页面刷新/崩溃可能释放锁，新标签持锁后检查 journal、原值与域收据再继续。旧版本页面不遵守锁，切换前须关闭或升级旧客户端并核对原始值；无法排除旧写入时不能承诺隔离。必须覆盖多标签竞争、锁超时/异常、刷新中断和恢复测试。锁和 journal 不构成跨浏览器/跨设备分布式事务。

## H1 Export 接口（Approved，2026-11-09）

```ts
interface ExportService {
  create(c:ExportRequest):AsyncResult<Commit<ExportRecord>>;
  list(q:Scope & {cursor?:string}):AsyncResult<Page<ExportRecord>>;
  get(q:Scope & {exportId:Id}):AsyncResult<ExportRecord>;
  generate(c:Command & Expected & {exportId:Id}):AsyncResult<Commit<ExportRecord>>;
  getFile(q:Scope & {exportId:Id}):AsyncResult<{metadata:ExportFileMetadata;bytes:Blob}>;
  recoverOperation(c:Command & {operationId:Id}):AsyncResult<Commit<ExportRecord>>;
}
interface ExportRepository extends ReceiptLookupRepository {
  list(q:Scope & {cursor?:string}):AsyncResult<Page<ExportRecord>>;
  get(q:Scope & {exportId:Id}):AsyncResult<ExportRecord>;
  getFile(q:Scope & {exportId:Id}):AsyncResult<{metadata:ExportFileMetadata;bytes:Blob}>;
  commit(b:WriteBatch<ExportRecord> & {file:{metadata:ExportFileMetadata;bytes:Blob}|null}):AsyncResult<Revision>;
}
```

所有命令沿用 CommandReceipt、项目 Web Lock、Guard、revision 和根 Journal；每次实际写入前重新检查 Guard。IdNamespace 增加 export / export_file，ProjectCommandOperation target.repository 增加 export。上述扩展只在同一 Service Graph 注册，不另建数据库或临时业务存储。

create 的幂等输入为项目、actor、格式及去重稳定排序的来源 ID 对。同 key 同 payload 返回原记录；不同 payload 返回 IDEMPOTENCY_CONFLICT。新 key 同范围允许独立导出。generate 的 key 绑定 exportId / expectedRevision；恢复读取原持久化输入和稳定文件 ID，而非将新 revision 写回旧 payload。成功收据优先于当前 revision 校验重放。

create 在校验正式来源与素材摘要后持久化根 Journal 和冻结快照，提交 prepared 记录与收据。generate 先保存根 Journal，受控生成文件，使用同一数据库事务提交 ready 记录、文件 Blob、metadata 和权威收据，最后完成根 Journal。跨 Repository 不宣称原子。失败前已提交内容按权威收据恢复；中途没有文件收据时重用原 ID / 快照生成。根 Journal 保存 JSON，不保存 Blob。存在已提交文件时只校验并补全 Journal，不覆盖文件。

original 保留字节及已知 MIME；未知 MIME 用 application/octet-stream。保留原文件名，输出只移除路径及控制字符；未知文件名用 material ID 和可确认扩展名。ZIP 使用 STORE 无压缩标准 ZIP；manifest.json 保存原名称、输出路径、项目、版本、来源、审核快照、MIME、大小和 SHA-256。共享 material ID 仅打包一份字节，多个版本映射同一文件；不同 material ID 的同名文件使用稳定 ID 路径避免覆盖。不得生成空文件冒充成功。

getFile 验证项目归属、ready 收据、文件大小和 SHA-256。素材读取失败/损坏、配额、锁、revision 和未知 schema 使用既有 ContractErrorCode，保留可诊断 Journal。下载由 UI 获取 Blob 后触发并释放临时 URL；只报告已触发、触发失败或保存结果无法确认，不写 download_succeeded 领域状态。

OperationRecoveryService 增加 ExportService create / generate 的确定性分发，按项目游标查询。未生成文件且来源已永久删除时拒绝恢复，不重新创建来源；已生成文件不依赖来源实体存活。
