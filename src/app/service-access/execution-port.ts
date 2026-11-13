import { apiClient } from '../../api/client.ts'
import type { WorkflowBindingProjection } from '../../infrastructure/repository/workflow-binding.ts'
import type { ExecutionPort, RunNode } from '../../services/workflow/canvas-execution.ts'
export function serverExecutionPort(projectId:string,canvasId:string,actorId:string,epoch:number):ExecutionPort {
  const root=`/api/v1/projects/${encodeURIComponent(projectId)}` as const,canvas=`${root}/canvases/${encodeURIComponent(canvasId)}` as const,runs=`${root}/workflows/executions` as const
  return {scope:JSON.stringify(['server',actorId,epoch,projectId,canvasId]),storageScope:JSON.stringify(['server',actorId,projectId,canvasId]),
    bindings:async signal=>(await apiClient.get<{bindings:WorkflowBindingProjection[]}>(`${canvas}/workflow-bindings`,signal)).bindings,
    capabilities:signal=>apiClient.get(`${root}/workflows/execution-capabilities`,signal),
    history:(id,cursor,signal)=>apiClient.get(`${runs}?definitionId=${encodeURIComponent(id)}&limit=20${cursor?'&cursor='+encodeURIComponent(cursor):''}`,signal),
    detail:(id,signal)=>apiClient.get(`${runs}/${encodeURIComponent(id)}`,signal),
    nodes:async(id,signal)=>{const nodes:RunNode[]=[];let cursor:string|null=null;const seen=new Set<string>();do{const page: {items:RunNode[];nextCursor:string|null}=await apiClient.get(`${runs}/${encodeURIComponent(id)}/nodes?limit=100${cursor?'&cursor='+encodeURIComponent(cursor):''}`,signal);nodes.push(...page.items);cursor=page.nextCursor;if(cursor&&seen.has(cursor))throw Error('节点列表游标无效。');if(cursor)seen.add(cursor)}while(cursor);return nodes},
    check:command=>apiClient.post(`${canvas}/workflow-executions/preflight`,command),
    start:(command,key)=>apiClient.post(`${canvas}/workflow-executions`,command,key),
    cancel:(id,revision,key)=>apiClient.post(`${runs}/${encodeURIComponent(id)}/cancel`,{expectedRevision:revision},key),
  }
}
