import {createHash,randomUUID} from 'node:crypto'
import type {CanvasObject} from '../../../../src/infrastructure/repository/domain.ts'
import {withWorkflowBinding} from '../../../../src/infrastructure/repository/workflow-binding.ts'
import type {PostgresRepositorySet} from '../../persistence/postgres.ts'
import {IdentityError} from '../identity/service.ts'
import type {ServerModeService} from '../server-mode/service.ts'
import {readTextTemplateInput,textTemplateDefinition,workflowTextTemplateId,workflowImageTemplateId,type WorkflowTextIntegration} from './text-template.ts'

/** Called inside the authorized Canvas write transaction and under its authoring lock. */
export async function createCanvasTextWorkflow(service:ServerModeService,repos:PostgresRepositorySet,integration:WorkflowTextIntegration,
  projectId:string,canvasId:string,actorId:string,key:string,body:Record<string,unknown>){
  const {expectedCanvasRevision,prompt:rawPrompt,model}=body
  const image=model!==undefined
  if(Object.keys(body).some(field=>field!=='expectedCanvasRevision'&&field!=='prompt'&&field!=='model'))
    throw new IdentityError('VALIDATION','文本 Workflow 参数无效。',422)
  if(!Number.isSafeInteger(expectedCanvasRevision)||Number(expectedCanvasRevision)<1)
    throw new IdentityError('VALIDATION','画布版本无效。',422)
  const activeTextModel=(await integration.resolveModel?.())??integration.model
  const activeImageModel=integration.imageModel?((await integration.resolveImageModel?.())??integration.imageModel):undefined
  const resolvedIntegration={...integration,model:activeTextModel,...(activeImageModel?{imageModel:activeImageModel}:{})}
  const {prompt}=readTextTemplateInput({prompt:rawPrompt,templateId:image?workflowImageTemplateId:workflowTextTemplateId,...(image?{model}:{})},resolvedIntegration.maxPromptBytes,false,resolvedIntegration.imageModel)
  const receiptService='CanvasWorkflow',operationName=image?'create-image':'create-text'
  const requestKey=JSON.stringify([actorId,canvasId,key])
  const payloadHash=createHash('sha256').update(JSON.stringify([expectedCanvasRevision,prompt,...(image?[model]:[])])).digest('hex')
  const previous=await repos.journal.findReceipt(projectId,receiptService,operationName,requestKey)
  if(previous){
    if(previous.payload_hash!==payloadHash)throw new IdentityError('VALIDATION','保存命令已用于其他内容。',409)
    return previous.result_snapshot
  }

  const canvas=await service.canvas(projectId,canvasId)
  if(canvas.document.revision!==expectedCanvasRevision)
    throw new IdentityError('VALIDATION','画布版本已变化，请重新读取。',409)
  const definition=await service.saveWorkflowDefinition(projectId,{...textTemplateDefinition(resolvedIntegration,prompt,image?'image':false),name:image?'图片生成':'文本生成'})
  const width=192,height=88,left=80,spacing=240
  let y=80
  const neighbors=canvas.objects.filter(object=>
    object.position.x<left+spacing+width&&object.position.x+object.size.width>left)
    .sort((first,second)=>first.position.y-second.position.y)
  for(const object of neighbors){
    if(y+height<=object.position.y)break
    if(y<object.position.y+object.size.height)y=object.position.y+object.size.height+24
  }
  const upsert=definition.nodes.map((node,index)=>{
    const object:CanvasObject={
      id:randomUUID(),projectId,documentId:canvasId,kind:'text',
      position:{x:left+spacing*index,y},size:{width,height},
      content:{name:index===0?'文本输入':(image?'生成图片':'生成文本'),text:''},
      references:[],source:{kind:'manual'},revision:1,
    }
    return withWorkflowBinding(object,{bindingVersion:1,workflowDefinitionId:definition.id,definitionRevision:definition.revision,nodeId:node.id})
  })
  const updated=await service.applyCanvas(projectId,canvasId,Number(expectedCanvasRevision),{upsert,deleteIds:[]})
  const resultSnapshot={definitionId:definition.id,canvas:updated}
  await repos.journal.recordReceipt(projectId,{id:randomUUID(),service:receiptService,operationName,idempotencyKey:requestKey,
    payloadHash,actorId,resultSnapshot,committedAt:new Date().toISOString()})
  return resultSnapshot
}
