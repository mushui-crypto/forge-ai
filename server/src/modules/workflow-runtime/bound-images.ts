import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { CanvasObject, WorkflowDefinitionV2, WorkflowExecution } from '../../../../src/infrastructure/repository/domain.ts'
import { readWorkflowBinding } from '../../../../src/infrastructure/repository/workflow-binding.ts'
import { createPostgresRepositories } from '../../persistence/postgres.ts'
import { ServerModeService } from '../server-mode/service.ts'
import { getCanvasOutputNodes } from './canvas-projection.ts'

export type BoundImageTarget = {canvasId:string;objectId:string;nodeId:string;revision:number;token:string}

function matches(object:CanvasObject,run:WorkflowExecution,nodeId:string) {
  const binding=readWorkflowBinding(object)
  return binding?.workflowDefinitionId===run.workflowDefinitionId&&binding.definitionRevision===run.workflowRevision&&binding.nodeId===nodeId
}

export async function freezeBoundImages(pool:Pool,client:PoolClient,run:WorkflowExecution,canvasId:string):Promise<BoundImageTarget[]> {
  const graph=run.definitionSnapshot as unknown as WorkflowDefinitionV2
  if(graph.schemaVersion!==2||getCanvasOutputNodes(graph).length)return []
  const selected=new Set(run.nodeRuns.map(node=>node.nodeId))
  const generators=graph.nodes.filter(node=>node.type==='ai.image.generate@1'&&selected.has(node.id))
  if(!generators.length)return []
  const canvasService=new ServerModeService(createPostgresRepositories(pool,{client}))
  const canvas=await canvasService.canvas(run.projectId,canvasId)
  const targets=generators.flatMap(({id})=>{
    const bound=canvas.objects.filter(object=>matches(object,run,id))
    const object=bound.length===1?bound[0]:undefined
    if(!object||!object.content||typeof object.content!=='object'||Array.isArray(object.content))return []
    const content=object.content
    if(object.kind==='text'&&(content.container||content.shape)||
      object.kind!=='text'&&(object.kind!=='image'||content.workflowImageSlot!==true))return []
    const token=randomUUID()
    return [{target:{canvasId,objectId:object.id,nodeId:id,revision:object.revision+1,token},object:{...object,content:{...content,workflowImageTarget:token}}}]
  })
  if(targets.length)await canvasService.applyCanvas(run.projectId,canvasId,canvas.document.revision,{upsert:targets.map(entry=>entry.object),deleteIds:[],objectIds:canvas.document.objectIds})
  return targets.map(entry=>entry.target)
}

export async function publishBoundImage(pool:Pool,client:PoolClient,run:WorkflowExecution,node:WorkflowExecution['nodeRuns'][number]) {
  const snapshot=(await client.query<{targets:BoundImageTarget[]}>(
    "SELECT payload->'canvasImageTargets' targets FROM workflow_execution_snapshots WHERE project_id=$1 AND execution_id=$2",
    [run.projectId,run.id])).rows[0]
  const target=snapshot?.targets?.find(item=>item.nodeId===node.nodeId)
  if(!target)return
  const slot=(await client.query<{output_id:string;material_id:string;uri:string;media_type:string;width:number;height:number;simulation:boolean}>(`
    SELECT s.output_id,s.material_id,m.uri,s.media_type,s.width,s.height,s.simulation FROM workflow_output_slots s
    JOIN material_metadata m ON m.project_id=s.project_id AND m.material_id=s.material_id
    WHERE s.project_id=$1 AND s.execution_id=$2 AND s.node_run_id=$3 AND s.attempt=$4 AND s.port_id='image'
      AND s.item_index=0 AND s.data_type='material.image@1' AND m.payload->>'storageState' IN ('verified','referenced')`,
    [run.projectId,run.id,node.id,node.attempts])).rows[0]
  if(!slot||slot.width<=0||slot.height<=0)return
  await client.query('SAVEPOINT workflow_bound_image')
  try{
    const lock=await client.query('SELECT id FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR UPDATE',[run.projectId,target.canvasId])
    if(lock.rowCount){
      const svc=new ServerModeService(createPostgresRepositories(pool,{client}))
      const canvas=await svc.canvas(run.projectId,target.canvasId)
      const old=canvas.objects.find(object=>object.id===target.objectId)
      if(old&&old.revision===target.revision&&matches(old,run,node.nodeId)&&old.content&&typeof old.content==='object'&&!Array.isArray(old.content)
        &&old.content.workflowImageTarget===target.token){
        const fields={...old.content}
        for(const key of ['text','textMode','textSizing','workflowImageTarget'])delete fields[key]
        const object:CanvasObject={...old,kind:'image',size:{width:old.size.width,height:old.size.width*slot.height/slot.width},
          source:{kind:'workflow',workflowExecutionId:run.id,taskRunId:run.taskRunId},
          content:{...fields,workflowImageSlot:true,result:true,
            material:{id:slot.material_id,uri:slot.uri,mediaType:slot.media_type,mock:slot.simulation},
            workflowOutput:{executionId:run.id,definitionId:run.workflowDefinitionId,definitionRevision:run.workflowRevision,nodeRunId:node.id,outputId:slot.output_id}}}
        await svc.applyCanvas(run.projectId,target.canvasId,canvas.document.revision,{upsert:[object],deleteIds:[],objectIds:canvas.document.objectIds})
      }
    }
  }catch(error){
    await client.query('ROLLBACK TO SAVEPOINT workflow_bound_image')
    console.warn('Workflow image was retained in run history after canvas write failed.',{executionId:run.id,nodeId:node.nodeId,errorType:error instanceof Error?error.name:'unknown'})
  }
  await client.query('RELEASE SAVEPOINT workflow_bound_image')
}
