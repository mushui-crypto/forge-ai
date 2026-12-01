import {createHash} from 'node:crypto'
import type {WorkflowExecution} from '../../../../src/infrastructure/repository/domain.ts'

// These bytes are persisted in snapshot hashes and embedded in list cursor filters.
export function canonicalWorkflowValue(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalWorkflowValue).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalWorkflowValue(item)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}
export function hashWorkflowValue(value:unknown):string{return createHash('sha256').update(canonicalWorkflowValue(value)).digest('hex')}
type SnapshotExecution=Pick<WorkflowExecution,'id'|'projectId'|'definitionSnapshot'|'contextSnapshot'>
export function workflowSnapshotHash(execution:SnapshotExecution,snapshot:unknown):string {
  return hashWorkflowValue({executionId:execution.id,projectId:execution.projectId,definitionSnapshot:execution.definitionSnapshot,
    contextSnapshot:execution.contextSnapshot,executionSnapshot:snapshot})
}
export function verifyWorkflowExecutionSnapshot(execution:SnapshotExecution,snapshot:unknown,expectedHash:string):boolean {
  try{return workflowSnapshotHash(execution,snapshot)===expectedHash}catch{return false}
}
