import type { PoolClient } from 'pg'
import { randomUUID } from 'node:crypto'
import type { WorkflowDefinitionV2 } from '../../../../src/infrastructure/repository/domain.ts'
import { readWorkflowDefinition, validateWorkflowDraft } from '../../../../src/infrastructure/repository/workflow-graph.ts'
import { workflowNodeRegistry } from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import type { ServerModeService } from '../server-mode/service.ts'

export type GenrePreset = { id:string; label:string; description:string; promptSuffix:string; recommendedSize?:string }
export type WorkflowTemplateSummary = { id:string; scope:'builtin'|'user'; name:string; description:string; category:string; genrePresets:GenrePreset[]; nodeCount:number; createdAt:string; updatedAt:string }
export const GENRE_PRESETS:GenrePreset[] = [
  {id:'anime-card',label:'二次元卡牌',description:'高精度二次元卡牌视觉',promptSuffix:'二次元卡牌游戏风格，精致立绘，清晰轮廓，华丽细节',recommendedSize:'1024x1024'},
  {id:'fantasy-rpg',label:'奇幻 RPG',description:'史诗奇幻角色与装备视觉',promptSuffix:'奇幻 RPG 游戏风格，史诗感，材质细节丰富，戏剧化光影',recommendedSize:'1024x1024'},
  {id:'chibi-casual',label:'Q版休闲',description:'轻松可爱的 Q 版游戏视觉',promptSuffix:'Q版休闲游戏风格，圆润可爱，明亮配色，亲和表情',recommendedSize:'1024x1024'},
  {id:'pixel-indie',label:'像素独立',description:'复古像素独立游戏视觉',promptSuffix:'像素独立游戏风格，清晰像素块，复古调色，有限色板',recommendedSize:'1024x1024'},
]
function summary(row:{template_id:string;scope:'builtin'|'user';name:string;description:string;category:string;genre_presets_json:GenrePreset[];definition_snapshot:WorkflowDefinitionV2;created_at:Date|string;updated_at:Date|string}):WorkflowTemplateSummary {
  return {id:row.template_id,scope:row.scope,name:row.name,description:row.description,category:row.category,genrePresets:Array.isArray(row.genre_presets_json)?row.genre_presets_json:[],nodeCount:Array.isArray(row.definition_snapshot?.nodes)?row.definition_snapshot.nodes.length:0,createdAt:new Date(row.created_at).toISOString(),updatedAt:new Date(row.updated_at).toISOString()}
}
export async function listWorkflowTemplates(client:Pick<PoolClient,'query'>,userId:string,scope?:string) {
  const result=await client.query(`SELECT template_id,scope,name,description,category,genre_presets_json,definition_snapshot,created_at,updated_at FROM workflow_templates WHERE archived_at IS NULL AND (scope='builtin' OR owner_user_id=$1) AND ($2::text IS NULL OR scope=$2) ORDER BY scope,name,template_id`,[userId,scope??null])
  return {items:result.rows.map(summary)}
}
export async function createWorkflowTemplate(client:Pick<PoolClient,'query'>,userId:string,definition:WorkflowDefinitionV2,name:string,description:string) {
  const id=randomUUID(), now=new Date().toISOString()
  const result=await client.query(`INSERT INTO workflow_templates(template_id,owner_user_id,scope,name,description,category,genre_presets_json,definition_snapshot,registry_version,created_at,updated_at) VALUES($1,$2,'user',$3,$4,'custom',$5,$6,$7,$8,$8) RETURNING template_id,scope,name,description,category,genre_presets_json,definition_snapshot,created_at,updated_at`,[id,userId,name,description,JSON.stringify([]),definition,definition.nodes[0]?.registryVersion??'forge-workflow-b01-v1',now])
  return summary(result.rows[0])
}
export async function useWorkflowTemplate(client:Pick<PoolClient,'query'>,service:ServerModeService,projectId:string,userId:string,templateId:string,name:string|undefined,presetId:string|undefined) {
  const result=await client.query(`SELECT * FROM workflow_templates WHERE template_id=$1 AND archived_at IS NULL AND (scope='builtin' OR owner_user_id=$2)`,[templateId,userId])
  const row=result.rows[0] as {definition_snapshot:WorkflowDefinitionV2;genre_presets_json:GenrePreset[];name:string}|undefined
  if(!row) throw Object.assign(new Error('Workflow template not found.'),{status:404,code:'NOT_FOUND'})
  const source=structuredClone(row.definition_snapshot) as unknown as {id:string;projectId:string;revision:number;schemaVersion:2;name:string;createdAt:string;nodes:Array<{id:string;type:string;name?:string;parameters:Record<string,unknown>;nodeSchemaVersion:number;registryVersion:string;inputs:WorkflowDefinitionV2['nodes'][number]['inputs'];outputs:WorkflowDefinitionV2['nodes'][number]['outputs']}>;edges:WorkflowDefinitionV2['edges']}
  const preset=presetId?(row.genre_presets_json??[]).find(item=>item.id===presetId):undefined
  if(presetId&&!preset) throw Object.assign(new Error('Genre preset not found.'),{status:422,code:'VALIDATION'})
  if(preset) {
    const text=source.nodes.find(node=>node.type==='asset.text@1')
    if(text) text.parameters={...(text.parameters&&typeof text.parameters==='object'?text.parameters:{}),text:String(text.parameters?.text??'')+' '+preset.promptSuffix}
    const image=source.nodes.find(node=>node.type==='ai.image.generate@1')
    if(image&&preset.recommendedSize) image.parameters={...(image.parameters&&typeof image.parameters==='object'?image.parameters:{}),size:preset.recommendedSize}
  }
  const next={...source,id:randomUUID(),projectId,revision:1,name:(name??source.name).trim()||source.name,createdAt:new Date().toISOString()}
  const parsed=readWorkflowDefinition(next,workflowNodeRegistry)
  if(!parsed.ok||!validateWorkflowDraft(next,workflowNodeRegistry).structurallyValid) throw Object.assign(new Error('Workflow template definition is invalid.'),{status:422,code:'VALIDATION'})
  return service.saveWorkflowDefinition(projectId,next as unknown as Record<string,unknown>)
}
export async function archiveWorkflowTemplate(client:Pick<PoolClient,'query'>,userId:string,templateId:string) {
  const result=await client.query(`UPDATE workflow_templates SET archived_at=NOW(),updated_at=NOW() WHERE template_id=$1 AND scope='user' AND owner_user_id=$2 AND archived_at IS NULL RETURNING template_id`,[templateId,userId])
  if(!result.rowCount) throw Object.assign(new Error('Only an owned user template can be deleted.'),{status:403,code:'FORBIDDEN'})
  return {deleted:true}
}
