import {projectionLifetime} from '../server-mode/canvas-object-lifetime.ts'
import {getCanvasOutputNodes,readCanvasOutputStrategy} from './canvas-projection.ts'
import type { DbExecutor } from '../../persistence/postgres.ts'
import type { CanvasObject, PersistedWorkflowDefinition } from '../../../../src/infrastructure/repository/domain.ts'
import { readWorkflowBinding } from '../../../../src/infrastructure/repository/workflow-binding.ts'

export type CanvasExecutionGuard = { canvasId: string; expectedCanvasRevision: number }
export class CanvasExecutionGuardError extends Error {
  readonly status:number;readonly code:string
  constructor(status: number, code: string, message: string) { super(message);this.status=status;this.code=code }
}
/** Same guard for preflight and the existing Run creation transaction. No Canvas DAG. */
export async function checkCanvasExecution(db: DbExecutor, projectId: string, guard: CanvasExecutionGuard, definition: PersistedWorkflowDefinition, lock = false) {
  if (!guard || typeof guard.canvasId !== 'string' || !guard.canvasId || !Number.isSafeInteger(guard.expectedCanvasRevision) || guard.expectedCanvasRevision < 1)
    throw new CanvasExecutionGuardError(400, 'INVALID_REQUEST', 'Canvas execution context is invalid.')
  const doc = (await db.query<{revision: number}>('SELECT revision FROM canvas_documents WHERE project_id=$1 AND id=$2' + (lock ? ' FOR NO KEY UPDATE' : ''), [projectId, guard.canvasId])).rows[0]
  if (!doc) throw new CanvasExecutionGuardError(404, 'NOT_FOUND', 'Canvas is not available in this project.')
  if (Number(doc.revision) !== guard.expectedCanvasRevision) throw new CanvasExecutionGuardError(409, 'CANVAS_REVISION_CONFLICT', 'Canvas changed. Reload and check the selected Workflow again.')
  const objects = (await db.query<{payload: CanvasObject}>('SELECT payload FROM canvas_objects WHERE project_id=$1 AND document_id=$2', [projectId, guard.canvasId])).rows.map(row => row.payload)
  const bindings = objects.flatMap(object => { const binding = readWorkflowBinding(object); return binding?.workflowDefinitionId === definition.id ? [binding] : [] })
  if (!bindings.length || bindings.some(b => b.definitionRevision !== definition.revision || !definition.nodes.some(n => n.id === b.nodeId)) || new Set(bindings.map(b => b.nodeId)).size !== bindings.length)
    throw new CanvasExecutionGuardError(422, 'INVALID_WORKFLOW_BINDING', 'Resolve this Canvas Workflow binding before starting a Run.')
  if (!('schemaVersion' in definition) || definition.schemaVersion !== 2) throw new CanvasExecutionGuardError(422, 'UNSUPPORTED_DEFINITION_VERSION', 'Canvas execution requires Definition v2.')
  const targets=new Set<string>()
  const outputs=getCanvasOutputNodes(definition)
  for(const output of outputs){
    const strategy=readCanvasOutputStrategy(output.parameters)
    if(!strategy||strategy.canvasId!==guard.canvasId)
      throw new CanvasExecutionGuardError(422,'INVALID_CANVAS_OUTPUT','Canvas Output is not configured for this canvas.')
    if(strategy.strategy==='target'){
      if(targets.has(strategy.targetId))
        throw new CanvasExecutionGuardError(422,'INVALID_CANVAS_OUTPUT','Canvas Outputs must have distinct bound targets.')
      targets.add(strategy.targetId)
      const target=objects.find(object=>object.id===strategy.targetId)
      if(!target||target.revision!==strategy.targetRevision||!['image','result'].includes(target.kind))
        throw new CanvasExecutionGuardError(409,'CANVAS_OUTPUT_TARGET_CONFLICT','The Canvas Output target changed. Save its configuration again.')
      if(outputs.length>1&&!projectionLifetime(target))
        throw new CanvasExecutionGuardError(409,'CANVAS_OUTPUT_TARGET_CONFLICT','Save the Canvas Workflow to refresh the output target identity.')
    }
  }
  return bindings.map(b => b.nodeId)
}
