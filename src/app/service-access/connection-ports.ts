import { createNodeRegistry, type NodeManifest } from '../../infrastructure/repository/workflow-node-registry.ts'
import type { AppAccess } from '../bootstrap/runtime.ts'
import { apiClient } from '../../api/client.ts'
import type { WorkflowDefinitionV2 } from '../../infrastructure/repository/domain.ts'
import type { Result } from '../../infrastructure/result/result.ts'
import type { ConnectionCanvas, ConnectionPort } from '../../services/workflow/canvas-connections.ts'
import { validateWorkflowDraft } from '../../infrastructure/repository/workflow-graph.ts'
const unwrap = <T>(result: Result<T>): T => { if (!result.ok) throw Object.assign(new Error(result.error.message), result.error); return result.value }
export function localConnectionPort(api: AppAccess, projectId: string, canvasId: string): ConnectionPort {
  const actorId = 'local-user', scope = JSON.stringify(['local',actorId,projectId,canvasId])
  return {
    scope, projectId, canvasId, canEdit: true,
    latest:async id=>{let cursor:string|undefined;do{const page=unwrap(await api.workflow.listDefinitions({projectId,cursor}));const d=page.items.find(d=>d.id===id);if(d)return d.revision;cursor=page.nextCursor??undefined}while(cursor);throw Error('Definition 不可读。')},
    canvas: async () => unwrap(await api.canvas.getDocument({projectId,documentId:canvasId})),
    definition: async (definitionId,revision) => { const d=unwrap(await api.workflow.getDefinition({projectId,definitionId,revision})); return 'schemaVersion' in d && d.schemaVersion===2 ? d as WorkflowDefinitionV2 : null },
    save: async (definition,expectedRevision,idempotencyKey) => unwrap(await api.workflow.saveDefinition({projectId,actorId,idempotencyKey,expectedRevision,definition})),
    preview: async input => unwrap(await api.canvas.previewBindingRevisionUpgrade({projectId,documentId:canvasId,...input})) as {allowed:boolean},
    commit: async (input,idempotencyKey) => unwrap(await api.canvas.commitBindingRevisionUpgrade({projectId,documentId:canvasId,actorId,idempotencyKey,...input})),
  }
}
export function serverConnectionPort(projectId: string, canvasId: string, actorId: string, canEdit: boolean, canvasInputDraft=false): ConnectionPort {
  const root=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
  const canvas=`${root}/canvases/${encodeURIComponent(canvasId)}` as const
  const definitionPath=(id:string)=>`${root}/workflows/definitions/${encodeURIComponent(id)}` as const
  return {
    scope:JSON.stringify(['server',actorId,projectId,canvasId]),projectId,canvasId,canEdit,canvasInputDraft,
    registry:async()=>{
      const {manifests}=await apiClient.get<{manifests:NodeManifest[]}>(`${root}/workflows/node-manifests`)
      return unwrap(createNodeRegistry(manifests))
    },
    canvas:()=>apiClient.get<ConnectionCanvas>(canvas),
    latest:async id=>(await apiClient.get<{revision:number}>(definitionPath(id))).revision,
    definition:async(id,revision)=>{
      const d=await apiClient.get<WorkflowDefinitionV2 & {kind:string}>(`${definitionPath(id)}?revision=${revision}`)
      if(d.kind!=='detail'||d.schemaVersion!==2)return null
      // G01 DTOs never pass back through the writer; reconstruct the approved fields.
      return {id:d.id,projectId:d.projectId,revision:d.revision,schemaVersion:2,name:d.name,nodes:d.nodes,edges:d.edges,createdAt:d.createdAt,
        ...(d.workflowOutputs?{workflowOutputs:d.workflowOutputs}:{})}
    },
    save:(d,expectedRevision,key,expectedCanvasRevision)=>{
      const managed=d.nodes.some(node=>node.registryVersion.endsWith('-canvas-output-v1'))
      const mismatch=canvasInputDraft&&validateWorkflowDraft(d).issues.some(issue=>issue.errorCode==='PORT_TYPE_MISMATCH')
      const scoped=canvasInputDraft&&expectedCanvasRevision!==undefined&&(managed||mismatch)
      return apiClient.patch<WorkflowDefinitionV2>(scoped?`${canvas}/workflows/${encodeURIComponent(d.id)}`:definitionPath(d.id),
        {schemaVersion:2,name:d.name,nodes:d.nodes,edges:d.edges,workflowOutputs:d.workflowOutputs,expectedRevision,
          ...(scoped&&{expectedCanvasRevision})},key)
    },
    preview:input=>apiClient.post<{allowed:boolean}>(`${canvas}/workflow-binding-upgrades/preview`,input),
    commit:(input,key)=>apiClient.post(`${canvas}/workflow-binding-upgrades`,input,key),
  }
}
