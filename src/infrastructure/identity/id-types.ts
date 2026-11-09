import type { AsyncResult, Result } from '../result/result.ts'

export type ProjectId = string
export type GlobalScope = { kind: 'global' }
export type ProjectScope = { kind: 'project'; projectId: ProjectId }
export type IdScope = GlobalScope | ProjectScope
export const ID_NAMESPACES = ['project','context','game_specification','canvas_document','canvas_object','asset','asset_specification','asset_version','material','task','task_run','plan','plan_step','agent_plan_detail','agent_invocation','workflow_definition','workflow_node','workflow_edge','workflow_execution','workflow_node_run','review','approval','operation','step','log','snapshot','artifact','export','export_file'] as const
export type IdNamespace = typeof ID_NAMESPACES[number]
export type LegacyId = {kind:'string';value:string} | {kind:'number';value:number}
// The browser-backed implementation is provided by persistent-id-generator.ts.
export interface IdGenerator {
  candidate(q: {namespace:IdNamespace}): Result<string>
  allocate(c:{scope:IdScope;namespace:IdNamespace;candidate:string;idempotencyKey:string;payloadHash:string;actorId:string}): AsyncResult<{id:string}>
  isAllocated(q:{scope:IdScope;namespace:IdNamespace;id:string}): AsyncResult<boolean>
  lookupAllocation(q:{scope:IdScope;namespace:IdNamespace;idempotencyKey:string;actorId:string}): AsyncResult<{id:string;payloadHash:string}|null>
  mapLegacy(c:{scope:IdScope;namespace:IdNamespace;legacyId:LegacyId;rawSnapshotRef:string;idempotencyKey:string;payloadHash:string;actorId:string}): AsyncResult<{id:string}>
  lookupLegacy(q:{scope:IdScope;namespace:IdNamespace;legacyId:LegacyId}): AsyncResult<string|null>
}
