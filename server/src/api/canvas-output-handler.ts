import type { RecordRequestRoute } from './request-route.ts'
import {createHash,randomUUID} from "node:crypto"
import type {PoolClient} from "pg"
import type {ProjectAction,ProjectRole} from "../modules/authorization/policy.ts"
import type {ServerModeService} from "../modules/server-mode/service.ts"
import type {SecurityAuditService} from "../modules/authorization/security-audit.ts"
import type {createPostgresRepositories} from "../persistence/postgres.ts"
import {WorkflowExecutionApi,type CanvasOutputCommand} from "../modules/workflow-runtime/api.ts"
import {requireProjectCanvasOutput,type CanvasOutputType} from "../modules/workflow-runtime/canvas-output-repository.ts"
import {outputError} from "../modules/workflow-runtime/canvas-output-authoring.ts"
import {parseCanvasRatio} from "../../../src/infrastructure/repository/canvas-generation.ts"
import {isWorkflowImageSize} from "../../../src/infrastructure/repository/workflow-image-sizes.ts"
import {BusinessApiError} from "./business-error.ts"
type Write = <T>(action:ProjectAction,resourceType:string,resourceId:string|null,fn:(service:ServerModeService,repositories:ReturnType<typeof createPostgresRepositories>,audit:SecurityAuditService,client:PoolClient)=>Promise<T>)=>Promise<T>
// Router retains authentication, transaction lifetime and audit ownership.
export async function handleCanvasOutputs(
 method:string,tail:string[],body:Record<string,unknown>,url:string|undefined,path:string,
 projectId:string,actorId:string,session:Parameters<WorkflowExecutionApi["createCanvasOutputExecution"]>[4],
 key:string|undefined,requestId:string,workflowRuntime:WorkflowExecutionApi|undefined,
 readTransaction:PoolClient|undefined,read:(action:ProjectAction)=>Promise<ProjectRole>,write:Write,
 authorizeWrite:(client:PoolClient)=>Promise<unknown>,generationUnavailable:()=>boolean,
 recordRoute:RecordRequestRoute=()=>{},
){
 const actor={userId:actorId},request={url},authorizationDb=readTransaction!
 let result:unknown,status=200
        recordRoute('canvas-output-runtime')
        if(!workflowRuntime)throw new BusinessApiError(503,'SERVICE_UNAVAILABLE','Workflow Runtime is unavailable.',true)
        const canvasId=tail[1]!,instanceId=tail[3],section=tail[4]
        if(method==='GET'&&tail.length<=5&&(!section||section==='history')){
          recordRoute(!instanceId?'/api/v1/projects/:projectId/canvases/:canvasId/workflow-outputs':section==='history'?'/api/v1/projects/:projectId/canvases/:canvasId/workflow-outputs/:outputId/history':'/api/v1/projects/:projectId/canvases/:canvasId/workflow-outputs/:outputId')
          await read('canvas.read')
          const role=await read('workflow.read')
          if(role!=='owner'&&role!=='editor')throw new BusinessApiError(404,'NOT_FOUND','Output is not available in this project.')
          await requireProjectCanvasOutput(authorizationDb,projectId,canvasId)
          const outputs=workflowRuntime.canvasOutputs(readTransaction!,projectId,canvasId)
          if(!instanceId)result={items:await Promise.all((await outputs.instances.list()).map(output=>outputs.describe(output)))}
          else if(section==='history'){
            const query=new URL(request.url||path,'http://localhost').searchParams
            const before=query.get('beforeVersion'),limit=query.get('limit')
            result=await outputs.instances.history(instanceId,{
              ...(before!==null&&{beforeVersion:Number(before)}),...(limit!==null&&{limit:Number(limit)}),
            })
          }else{
            const output=await outputs.instances.get(instanceId)
            if(!output)outputError(404,'NOT_FOUND','Output 不可用。')
            result=await outputs.describe(output)
          }
        }else if(method==='POST'&&tail.length===5&&instanceId&&section==='executions'){
          recordRoute('/api/v1/projects/:projectId/canvases/:canvasId/workflow-outputs/:outputId/executions')
          const command=parseCanvasOutputCommand(body)
          const created=await workflowRuntime.createCanvasOutputExecution(projectId,canvasId,instanceId,actor.userId,session,key!,command,requestId)
          status=created.status
          result=created.data
        }else if(method==='POST'&&(tail.length===3||tail.length===5&&instanceId&&section==='regeneration-draft')||
          method==='PATCH'&&instanceId&&(tail.length===4||tail.length===5&&section==='selection')){
          recordRoute(section==='regeneration-draft'?'/api/v1/projects/:projectId/canvases/:canvasId/workflow-outputs/:outputId/regeneration-draft':section==='selection'?'/api/v1/projects/:projectId/canvases/:canvasId/workflow-outputs/:outputId/selection':method==='POST'?'/api/v1/projects/:projectId/canvases/:canvasId/workflow-outputs':'/api/v1/projects/:projectId/canvases/:canvasId/workflow-outputs/:outputId')
          const operation=section==='regeneration-draft'?'canvas-output.regeneration-draft':
            method==='POST'?'canvas-output.create':section==='selection'?'canvas-output.select':'canvas-output.type'
          result=await write('canvas.write','workflow-output',instanceId??canvasId,async(_service,repositories,_audit,client)=>{
            await authorizeWrite(client)
            await requireProjectCanvasOutput(client,projectId,canvasId)
            if(section!=='selection'&&generationUnavailable())
              outputError(503,'UNSUPPORTED_NODE_CAPABILITY','此项目未启用 Output 的生成能力。')
            const digest=hash(JSON.stringify({canvasId,instanceId:instanceId??null,actorId:actor.userId,body:Object.fromEntries(Object.entries(body).sort(([a],[b])=>a.localeCompare(b)))}))
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[JSON.stringify([projectId,operation,key])])
            const previous=await repositories.journal.findReceipt(projectId,'ServerModeApi',operation,key!)
            if(previous){
              if(previous.payload_hash!==digest)throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key conflicts with a different request.')
              return previous.result_snapshot
            }
            const outputs=workflowRuntime.canvasOutputs(client,projectId,canvasId)
            let value
            if(section==='regeneration-draft'){
              requireOutputFields(body,['expectedCanvasRevision'])
              value=await outputs.createRegenerationDraft(instanceId!,outputRevision(body.expectedCanvasRevision))
            }else if(method==='POST'){
              requireOutputFields(body,['definitionId','definitionRevision','nodeId','generationType','expectedCanvasRevision'])
              value=await outputs.create({definitionId:outputIdField(body.definitionId),definitionRevision:outputRevision(body.definitionRevision),
                nodeId:outputIdField(body.nodeId),generationType:parseOutputGenerationType(body.generationType),expectedCanvasRevision:outputRevision(body.expectedCanvasRevision)})
            }else if(section==='selection'){
              requireOutputFields(body,['expectedSelectionRevision','executionId','outputId'])
              value=await outputs.instances.select(instanceId!,{executionId:outputIdField(body.executionId),outputId:outputIdField(body.outputId),
                expectedSelectionRevision:outputRevision(body.expectedSelectionRevision,true)})
            }else{
              requireOutputFields(body,['generationType','expectedCanvasRevision'])
              value=await outputs.changeType(instanceId!,parseOutputGenerationType(body.generationType),outputRevision(body.expectedCanvasRevision))
            }
            await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName:operation,
              actorId:actor.userId,idempotencyKey:key!,payloadHash:digest,resultSnapshot:value,committedAt:new Date().toISOString()})
            return value
          })
          if(method==='POST')status=201
        }else {recordRoute('unmatched');throw new BusinessApiError(404,'NOT_FOUND','Workflow Output route not found.')}
 return {status,data:result}
}
function requireOutputFields(body:Record<string,unknown>,fields:readonly string[]) {
  if(body.version!==1||Object.keys(body).some(key=>key!=='version'&&!fields.includes(key))){
    outputError(400,'INVALID_REQUEST','Output 请求版本或字段无效。')
  }
}
function outputRevision(value:unknown,allowZero=false):number {
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<(allowZero?0:1)||value>2147483647){
    outputError(400,'INVALID_REQUEST','Output 请求中的版本号无效。')
  }
  return value
}
function outputIdField(value:unknown):string {
  if(typeof value!=='string'||!value||value.length>200||value.includes('\0')){
    outputError(400,'INVALID_REQUEST','Output 请求中的标识无效。')
  }
  return value
}
function parseOutputGenerationType(value:unknown):CanvasOutputType {
  if(value!=='text'&&value!=='image')outputError(422,'UNSUPPORTED_NODE_CAPABILITY','Output 只支持文本或图片生成。')
  return value
}
function parseCanvasOutputCommand(body:Record<string,unknown>):CanvasOutputCommand {
  const {action,baseResult,name,instruction}=body
  const instructionEdgeIds=body.instructionEdgeIds===undefined&&typeof instruction==='string'?[]:body.instructionEdgeIds
  if(action!=='generate'&&action!=='regenerate'&&action!=='iterate'&&action!=='branch')outputError(400,'INVALID_REQUEST','Output 执行操作无效。')
  const expectedCanvasRevision=outputRevision(body.expectedCanvasRevision)
  if(action==='generate'||action==='regenerate'){
    requireOutputFields(body,['action','expectedCanvasRevision','aspectRatio','imageSize'])
    const {aspectRatio,imageSize}=body
    if (aspectRatio !== undefined && (typeof aspectRatio !== 'string' || parseCanvasRatio(aspectRatio) === null) ||
      imageSize !== undefined && !isWorkflowImageSize(imageSize)) {
      outputError(422,'INVALID_REQUEST','图片比例或清晰度无效。')
    }
    return {version:1,action,expectedCanvasRevision,...(aspectRatio && {aspectRatio}),...(imageSize && {imageSize})}
  }
  requireOutputFields(body,['action','expectedCanvasRevision','expectedSelectionRevision','baseResult','instructionEdgeIds',
    ...(action==='branch'?['name']:['instruction'])])
  if(!baseResult||typeof baseResult!=='object'||Array.isArray(baseResult)||
    Object.keys(baseResult).some(key=>key!=='executionId'&&key!=='outputId')||
    !Array.isArray(instructionEdgeIds)||(!instructionEdgeIds.length&&instruction===undefined)||instructionEdgeIds.length>100||
    instruction!==undefined&&(typeof instruction!=='string'||!instruction.trim()||Buffer.byteLength(instruction)>1024*1024)||
    new Set(instructionEdgeIds).size!==instructionEdgeIds.length||
    name!==undefined&&(typeof name!=='string'||!name.trim()||name.trim().length>160)){
    outputError(400,'INVALID_REQUEST','请选择基准结果，并提供有效的修改指令。')
  }
  const base=baseResult as Record<string,unknown>
  return {version:1,action,expectedCanvasRevision,expectedSelectionRevision:outputRevision(body.expectedSelectionRevision,true),
    baseResult:{executionId:outputIdField(base.executionId),outputId:outputIdField(base.outputId)},
    instructionEdgeIds:instructionEdgeIds.map(outputIdField),...(typeof instruction==='string'&&{instruction:instruction.trim()}),...(typeof name==='string'&&{name:name.trim()})}
}
function hash(value:string):string{return createHash('sha256').update(value).digest('hex')}
