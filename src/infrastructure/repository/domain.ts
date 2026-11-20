import type {Json} from './contract.ts'
import type {MaterialRef,ActualMetadata} from '../material/material-storage.ts'
export type DeepReadonly<T> = T extends readonly (infer U)[] ? readonly DeepReadonly<U>[] : T extends object ? {readonly [K in keyof T]:DeepReadonly<T[K]>} : T
export type ArtifactSource={kind:'manual'|'canvas'|'task'|'workflow'|'legacy';taskId?:string;taskRunId?:string;workflowExecutionId?:string;canvasDocumentId?:string;canvasObjectId?:string;legacyText?:string}
export interface Project {id:string;name:string;currentContextId:string;currentGameSpecId:string|null;revision:number;createdAt:string;updatedAt:string}
export interface ProjectContext {id:string;projectId:string;revision:number;description:string;visualStyle:string;constraints:string[];createdAt:string}
export interface GameSpecification {id:string;projectId:string;revision:number;goal:string;platform:string|null;engine:string|null;rules:string[];assumptions:string[];createdAt:string}
export interface CanvasDocument {id:string;projectId:string;revision:number;objectIds:string[];createdAt:string;updatedAt:string}
export interface CanvasObject {id:string;projectId:string;documentId:string;kind:'image'|'text'|'reference'|'result';position:{x:number;y:number};size:{width:number;height:number};content:Json;references:{assetId?:string;versionId?:string;objectId?:string;workflowInput?:{definitionId:string;nodeId:string;portId:string}}[];source:ArtifactSource;revision:number}
export interface Asset {id:string;projectId:string;name:string;description?:string;tags?:string[];deletedAt?:string|null;type:string;specificationId:string;currentVersionId:string;source:ArtifactSource;revision:number;createdAt:string;updatedAt:string}
export interface AssetSpecification {id:string;projectId:string;assetId:string;revision:number;usage:string;visualStyle:string;target:{width:number|null;height:number|null;format:string|null;engine:string|null};constraints:string[];referenceAssetIds:string[];createdAt:string;updatedAt:string}
export type AssetVersion=DeepReadonly<{id:string;projectId:string;assetId:string;versionNumber:number;parentVersionId:string|null;restoredFromVersionId:string|null;specificationSnapshot:AssetSpecification;material:MaterialRef;actualMetadata:ActualMetadata;source:ArtifactSource;changeNote:string;createdAt:string}>
export type AssetOperationReceipt=DeepReadonly<{operationId:string;projectId:string;operationName:'create'|'update_specification'|'update_metadata'|'trash'|'restore_asset'|'append_version'|'select_current'|'restore'|'review_output';idempotencyKey:string;payloadHash:string;assetId:string;outputVersionId:string|null;resultSnapshot:Json;committedAt:string}>
export type WorkflowDefinition=DeepReadonly<{id:string;projectId:string;revision:number;name:string;nodes:{id:string;type:string;parameters:Json}[];edges:{id:string;from:string;to:string}[];createdAt:string}>
export interface ExecutionContextSnapshot {id:string;projectId:string;project:Project;context:ProjectContext;gameSpecification:GameSpecification|null;assets:{asset:Asset;specification:AssetSpecification;version:AssetVersion}[];capturedAt:string;canvasSource?:DeepReadonly<{object:CanvasObject;capturedAt:string}>}
export interface AgentPlan {id:string;taskId:string;projectId:string;revision:number;steps:{id:string;title:string}[];workflowSelection:WorkflowDefinition|null;status:'draft'|'awaiting_confirmation'|'confirmed'|'cancelled';confirmation:{actorId:string;at:string}|null;createdAt:string}
export interface Task {id:string;projectId:string;initiator:'user'|'canvas'|'editor'|'workflow';intent:string;source:ArtifactSource;creationContextSnapshot:ExecutionContextSnapshot;planId:string;runIds:string[];latestRunId:string|null;createdAt:string;updatedAt:string}
export type RunStatus='pending'|'planning'|'awaiting_approval'|'running'|'paused'|'succeeded'|'failed'|'cancelled'
export type ArtifactRef={kind:'asset_version'|'canvas_object'|'build';id:string}
export interface TaskRun {id:string;taskId:string;projectId:string;runNumber:number;status:RunStatus;planSnapshot:DeepReadonly<AgentPlan>;contextSnapshot:DeepReadonly<ExecutionContextSnapshot>;steps:{id:string;runId:string;sequence:number;title:string;status:'pending'|'running'|'awaiting_approval'|'succeeded'|'failed'|'cancelled';inputRefs:ArtifactRef[];outputRefs:ArtifactRef[];error:string|null}[];logs:{id:string;runId:string;at:string;message:string;level:'info'|'warning'|'error'}[];workflowExecutionIds:string[];budgetSnapshot:DeepReadonly<Json>;artifactRefs:ArtifactRef[];createdAt:string;startedAt:string|null;completedAt:string|null;error:string|null}
export type WorkflowStatus='pending'|'running'|'paused'|'awaiting_review'|'needs_revision'|'succeeded'|'failed'|'cancelled'
export interface WorkflowNodeRun {id:string;executionId:string;nodeId:string;status:'pending'|'running'|'awaiting_review'|'succeeded'|'failed'|'cancelled';attempts:number;inputRefs:string[];outputRefs:string[];error:string|null}
export interface WorkflowExecution {id:string;projectId:string;taskRunId:string;workflowDefinitionId:string;workflowRevision:number;definitionSnapshot:WorkflowDefinition;contextSnapshot:DeepReadonly<ExecutionContextSnapshot>;nodeRuns:WorkflowNodeRun[];status:WorkflowStatus;createdAt:string;completedAt:string|null}
export interface ReviewRecord {id:string;projectId:string;taskRunId:string;workflowExecutionId:string|null;nodeRunId:string|null;targetAssetId:string|null;targetVersionId:string|null;status:'open'|'committing'|'approved'|'changes_requested'|'rejected'|'cancelled';createdAt:string}
export interface ApprovalAction {readonly id:string;readonly reviewId:string;readonly projectId:string;readonly taskRunId:string;readonly idempotencyKey:string;readonly decision:'approve'|'request_changes'|'reject';readonly actorId:string;readonly comment:string;readonly createdAt:string;readonly outputVersionId:string|null}
export type WorkflowStartOperation={readonly id:string;readonly projectId:string;readonly taskRunId:string;readonly definitionId:string;readonly definitionRevision:number;readonly definitionSnapshot:WorkflowDefinition;readonly contextSnapshot:DeepReadonly<ExecutionContextSnapshot>;readonly nodeRuns:readonly DeepReadonly<WorkflowNodeRun>[];readonly idempotencyKey:string;readonly payloadHash:string;state:'prepared'|'execution_committed'|'run_linked'|'completed'|'aborted';readonly executionId:string;readonly createdAt:string}
export type WorkflowTransitionPayload=
 | {kind:'control';action:'pause'|'resume'|'cancel'|'regenerate';newNodeRuns:WorkflowNodeRun[]}
 | {kind:'node';nodeRunId:string;expectedStatus:WorkflowNodeRun['status'];status:WorkflowNodeRun['status'];outputRefs:string[];error:string|null}
 | {kind:'review_sync';reviewOperationId:string}
export type WorkflowTransitionOperation={readonly id:string;readonly projectId:string;readonly taskRunId:string;readonly executionId:string;readonly idempotencyKey:string;readonly payloadHash:string;readonly from:WorkflowStatus;readonly to:WorkflowStatus;readonly payload:DeepReadonly<WorkflowTransitionPayload>;state:'prepared'|'execution_committed'|'run_synced'|'completed'|'aborted';readonly createdAt:string}
export type ReviewOpenOperation={readonly id:string;readonly projectId:string;readonly reviewId:string;readonly taskRunId:string;readonly workflowExecutionId:string|null;readonly nodeRunId:string|null;readonly workflowTransitionOperationId:string|null;readonly targetAssetId:string|null;readonly targetVersionId:string|null;readonly idempotencyKey:string;readonly payloadHash:string;state:'prepared'|'review_created'|'execution_synced'|'completed'|'aborted';readonly createdAt:string}
export type ReviewOperation={readonly id:string;readonly projectId:string;readonly reviewId:string;readonly taskRunId:string;readonly idempotencyKey:string;readonly payloadHash:string;readonly decision:'approve'|'request_changes'|'reject';readonly actorId:string;readonly comment:string;readonly targetAssetId:string|null;readonly targetVersionId:string|null;readonly expectedAssetRevision:number|null;readonly specificationSnapshot:DeepReadonly<AssetSpecification>|null;readonly workflowTransitionOperationId:string|null;readonly output:DeepReadonly<{material:MaterialRef;actual:ActualMetadata;changeNote:string}>|null;state:'prepared'|'asset_committed'|'decision_recorded'|'completed'|'aborted';outputVersionId:string|null;readonly createdAt:string}

export type ExportFormat='original'|'zip'
export type ExportStatus='prepared'|'generating'|'ready'|'failed'
export type ExportRequest={projectId:string;actorId:string;idempotencyKey:string;format:ExportFormat;sources:readonly {assetId:string;assetVersionId:string}[]}
export type ExportSourceSnapshot=DeepReadonly<{asset:Asset;version:AssetVersion;material:import('../material/material-storage.ts').MaterialMetadata;reviews:{review:ReviewRecord;actions:ApprovalAction[]}[];canvasSource:ExecutionContextSnapshot['canvasSource']|null}>
export type ExportFileMetadata=DeepReadonly<{id:string;projectId:string;fileName:string;mediaType:string;sizeBytes:number;sha256:string;createdAt:string}>
export type ExportFailure=Readonly<{code:import('../result/result.ts').ContractErrorCode;message:string;retryable:boolean;operationId:string}>
export type ExportRecord={readonly id:string;readonly projectId:string;revision:number;readonly actorId:string;readonly idempotencyKey:string;readonly payloadHash:string;readonly format:ExportFormat;readonly sourceSnapshot:readonly ExportSourceSnapshot[];status:ExportStatus;file:ExportFileMetadata|null;failure:ExportFailure|null;readonly createdAt:string;updatedAt:string}

// P09: additive contracts. Existing writers and historical snapshots remain v1.
export type WorkflowDefinitionV1 = WorkflowDefinition
export type WorkflowDataType = 'text@1' | 'json@1' | 'material.image@1' | 'material.video@1' | 'material.audio@1' | 'material.model3d@1' | 'asset-version@1' | 'boolean@1' | 'any@1'
export type WorkflowPort = { id:string; name:string; direction:'input'|'output'; dataType:WorkflowDataType; required:boolean; multiple?:boolean }
export type WorkflowEdgeV2 = { id:string; from:{nodeId:string;portId:string|null}; to:{nodeId:string;portId:string|null}; relationType:'data'|'dependency'|'reference' }
/** A versioned display name for an existing output port. */
export type WorkflowOutputDeclaration = {nodeId:string;portId:string;name:string}
export type WorkflowImageInput = {assetId:string;versionId:string}
/** Inactive Input values are editor settings. The executor reads only the active parameters. */
export type WorkflowInputSettings = {text?:string;image?:WorkflowImageInput}
export type WorkflowDefinitionV2 = DeepReadonly<{
  id:string; projectId:string; revision:number; schemaVersion:2; name:string; createdAt:string
  nodes:{id:string;type:string;name?:string;parameters:Json;nodeSchemaVersion:number;registryVersion:string;inputs:WorkflowPort[];outputs:WorkflowPort[];inputSettings?:WorkflowInputSettings}[]
  edges:WorkflowEdgeV2[]
  workflowOutputs?:WorkflowOutputDeclaration[]
}>
export type PersistedWorkflowDefinition = WorkflowDefinitionV1 | WorkflowDefinitionV2
