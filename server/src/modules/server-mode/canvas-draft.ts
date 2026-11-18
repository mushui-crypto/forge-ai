import {createHash,randomUUID} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import type {CanvasObject} from '../../../../src/infrastructure/repository/domain.ts'
import {createPostgresRepositories} from '../../persistence/postgres.ts'
import {IdentityError} from '../identity/service.ts'
import {MembershipService} from '../membership/service.ts'
import type {StorageService} from '../storage/service.ts'
import {workflowNodeRegistry} from '../../../../src/infrastructure/repository/workflow-node-registry.ts'
import {createCanvasTextWorkflow} from '../workflow-runtime/canvas-text-authoring.ts'
import type {WorkflowTextIntegration} from '../workflow-runtime/text-template.ts'
import {authorizeProject} from '../authorization/policy.ts'
import {ServerModeService} from './service.ts'

export const canvasDraftId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const invalid=()=>new IdentityError('VALIDATION','草稿编辑内容无效。',422)
const conflict=()=>new IdentityError('EMAIL_UNAVAILABLE','草稿已更新，请重新打开。',409)

export async function readCanvasDraftOwner(client:Pick<Pool,'query'>,id:string){
  const result=await client.query<{owner:string|null}>("SELECT payload->>'canvasDraftOwnerId' owner FROM projects WHERE id=$1",[id])
  return result.rows[0]
}

export async function saveCanvasDraft(pool:Pool,client:PoolClient,input:{
  id:string;actor:{userId:string;email:string};key:string;body:Record<string,unknown>;image:boolean
  integration?:WorkflowTextIntegration;storage?:StorageService
}){
  const {id,actor,key,body,image,integration,storage}=input
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('canvas-draft:' || $1, 0))",[id])
  const existing=await readCanvasDraftOwner(client,id)
  if(existing&&existing.owner!==actor.userId)throw new IdentityError('NOT_FOUND','草稿不存在。',404)
  if(existing)await authorizeProject(client,actor.userId,id,'canvas.write',true)
  const repos=createPostgresRepositories(pool,{client})
  const service=new ServerModeService(repos,integration?.registry??workflowNodeRegistry)
  const operationName=image?'add-image':'create'
  const payloadHash=digest(body)
  if(existing){
    const previous=await repos.journal.findReceipt(id,'CanvasDraft',operationName,key)
    if(previous){
      if(previous.payload_hash!==payloadHash)throw conflict()
      return previous.result_snapshot
    }
  }
  const expectedRevision=body.expectedRevision
  if(!Number.isSafeInteger(expectedRevision)||Number(expectedRevision)<0||(!image&&expectedRevision!==0))throw invalid()
  if(existing?(!image||expectedRevision===0):expectedRevision!==0)throw conflict()
  if(!existing){
    await new MembershipService(pool).insertCanvasDraft(client,actor,id)
    await service.createCanvas(id,id)
  }

  let resultSnapshot
  if(!image&&body.forAgent===true){
    if(Object.keys(body).length!==2)throw invalid()
    resultSnapshot={canvas:await service.canvas(id,id)}
  }else if(!image&&typeof body.prompt==='string'){
    if(!integration)throw new IdentityError('VALIDATION','此工作台尚未启用文本 Workflow。',503)
    if(Object.keys(body).some(key=>!['expectedRevision','prompt','model'].includes(key)))throw invalid()
    resultSnapshot=await createCanvasTextWorkflow(service,repos,integration,id,id,actor.userId,key,
      {prompt:body.prompt,expectedCanvasRevision:1,...(body.model!==undefined?{model:body.model}:{})})
  }else{
    let upsert:unknown
    if(image){
      const {fileName,mediaType,content,x,y,objectId}=body
      if(typeof fileName!=='string'||typeof content!=='string'||typeof objectId!=='string'||!canvasDraftId.test(objectId)||
        typeof x!=='number'||!Number.isFinite(x)||typeof y!=='number'||!Number.isFinite(y)||
        typeof mediaType!=='string'||!['image/png','image/jpeg','image/webp'].includes(mediaType))throw invalid()
      if(!storage)throw new IdentityError('VALIDATION','此工作台尚未配置图片存储。',503)
      const bytes=Buffer.from(content,'base64')
      if(!bytes.length||bytes.length>2*1024*1024||bytes.toString('base64')!==content)throw invalid()
      const current=await service.canvas(id,id)
      if(current.document.revision!==Math.max(1,Number(expectedRevision))||current.document.objectIds.includes(objectId))throw conflict()
      const material=await storage.saveGenerated(client,{projectId:id,fileName,mediaType,bytes,source:{kind:'manual-upload'},
        objectKey:`projects/${id}/objects/draft-${digest([actor.userId,key,payloadHash])}`,
        owner:{type:'canvas_object',id:objectId}})
      upsert=[{
        id:objectId,kind:'image',projectId:id,documentId:id,position:{x,y},size:{width:260,height:190},revision:1,
        content:{name:material.originalFileName,material:{id:material.materialId,uri:material.uri,mediaType,mock:false}},
        references:[],source:{kind:'manual'},
      } satisfies CanvasObject]
    }else{
      if(Object.keys(body).length!==2||!Array.isArray(body.objects)||!body.objects.length)throw invalid()
      upsert=body.objects.map(object=>{
        if(!object||typeof object.id!=='string'||!canvasDraftId.test(object.id)||!['text','image','reference','result'].includes(object.kind)||
          !Number.isFinite(object.position?.x)||!Number.isFinite(object.position?.y)||!Array.isArray(object.references)||
          object.references.some((ref:CanvasObject['references'][number])=>!ref||!ref.objectId||ref.assetId||ref.versionId||ref.workflowInput)||
          !object.content||typeof object.content!=='object'||Array.isArray(object.content)||object.content.workflowBinding||
          object.content.material||object.content.gameHtml)throw invalid()
        return {...object,projectId:id,documentId:id,source:{kind:'manual'}}
      })
    }
    resultSnapshot={canvas:await service.applyCanvas(id,id,Math.max(1,Number(expectedRevision)),{upsert,deleteIds:[]})}
  }
  await repos.journal.recordReceipt(id,{id:randomUUID(),service:'CanvasDraft',operationName,idempotencyKey:key,
    payloadHash,actorId:actor.userId,resultSnapshot,committedAt:new Date().toISOString()})
  return resultSnapshot
}
