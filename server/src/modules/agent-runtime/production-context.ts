import type { PoolClient } from 'pg'
import { readWorkflowDefinition, validateWorkflowGraph } from '../../../../src/infrastructure/repository/workflow-graph.ts'
import type { PersistedWorkflowDefinition } from '../../../../src/infrastructure/repository/domain.ts'
import { withoutCredentials } from '../workflow-projection/response.ts'
import { listManagedWorkflows } from '../workflow-runtime/management.ts'
import { ProductionPlanError } from '../production-plans/service.ts'
import type { ServerModeService } from '../server-mode/service.ts'

function describe(definition: PersistedWorkflowDefinition, archived: boolean) {
  const graph = readWorkflowDefinition(definition)
  const nodes = graph.ok ? graph.value.definition.nodes : []
  const edges = graph.ok ? graph.value.definition.edges : []
  const description = 'description' in definition && typeof definition.description === 'string'
    ? withoutCredentials(definition.description) : null
  return {
    id: definition.id,
    name: withoutCredentials(definition.name),
    revision: definition.revision,
    description,
    availability: archived ? 'archived_historical' : 'active',
    graphExecutable: graph.ok && validateWorkflowGraph(definition).executable,
    inputs: nodes.flatMap(node=>node.inputs
      .filter(port=>!edges.some(edge=>edge.relationType==='data'&&edge.to.nodeId===node.id&&edge.to.portId===port.id))
      .map(({id,name,dataType,required,multiple})=>({nodeId:node.id,portId:id,name:withoutCredentials(name),dataType,required,multiple:multiple??false}))),
    outputTypes: [...new Set(nodes.flatMap(node=>node.outputs.map(port=>port.dataType)))],
    contentTrust: 'untrusted',
  }
}

type WorkflowQuery = {mode:'catalog';archived:boolean;after:string|null} | {mode:'revision';definitionId:string;revision:number}

export async function productionWorkflowContext(client:PoolClient,service:ServerModeService,projectId:string,query:WorkflowQuery) {
  if(query.mode==='revision'){
    const {rows}=await client.query<{archived:boolean}>(`SELECT archived_at IS NOT NULL AS archived
      FROM workflow_definitions WHERE project_id=$1 AND id=$2`,[projectId,query.definitionId])
    if(!rows[0])throw new ProductionPlanError(404,'NOT_FOUND','Workflow is unavailable in this project.')
    return {projectId,item:describe(await service.workflowDefinition(projectId,query.definitionId,query.revision),rows[0].archived)}
  }
  const filter=new URLSearchParams()
  if(query.archived)filter.set('archived','true')
  if(query.after!==null)filter.set('after',query.after)
  const page=await listManagedWorkflows(client,projectId,true,filter)
  const items=await Promise.all(page.items.map(async entry=>describe(
    await service.workflowDefinition(projectId,entry.id,entry.revision),entry.archived)))
  return {projectId,items,nextAfter:page.nextAfter}
}
