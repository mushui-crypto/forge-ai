import type {DbExecutor} from '../../persistence/postgres.ts'

export function workflowGenerationLimit(value=process.env.FORGE_WORKFLOW_MAX_GENERATION_NODES):number {
  const limit=Number(value??12)
  if(!Number.isInteger(limit)||limit<1||limit>64)throw new Error('Invalid Workflow generation node limit.')
  return limit
}

export function generationMedia(type:string):'text'|'image'|undefined {
  if(type==='ai.image.generate@1')return 'image'
  if(type==='ai.text.generate@1'||type==='ai.image.describe@1')return 'text'
}

export function hasMultipleGenerators(definition:{nodes:readonly {type:string}[]}) {
  return definition.nodes.some(node=>node.type==='output.canvas@1')&&
    definition.nodes.filter(node=>node.type==='ai.image.generate@1').length>1
}

export const dispatchNames={
  text:['workflow.d2.text.stub','workflow.d2.text.tokenbox'],
  image:['workflow.d2.image.tokenbox'],
}

export async function countWorkflowDispatches(db:DbExecutor,projectId:string,kind:keyof typeof dispatchNames):Promise<number> {
  const {rows:[usage]}=await db.query<{total:number}>(
    `SELECT count(*)::int total FROM agent_invocations
     WHERE project_id=$1 AND payload->>'name'=ANY($2::text[])
     AND coalesce(payload->>'error','') NOT IN ('model_calls_disabled','model_concurrency_limit')`,
    [projectId,dispatchNames[kind]],
  )
  return usage!.total
}
