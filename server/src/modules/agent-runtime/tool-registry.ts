import { ProductionPlanError, ProductionPlans } from '../production-plans/service.ts'
import { productionWorkflowContext } from './production-context.ts'
import type {CanvasObject} from '../../../../src/infrastructure/repository/domain.ts'
import {canvasNodeLifetime,readCanvasOutputDraft} from '../../../../src/infrastructure/repository/canvas-generation.ts'
import { reserveCanvasGeneration, type CanvasGeneration, type CanvasGenerationCandidate } from '../../../../src/infrastructure/repository/canvas-generation.ts'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { ServerToolName } from './server-tool-contract.ts'
import { productionContextTools, validateServerToolInput } from './server-tool-contract.ts'
import type { ServerModeService } from '../server-mode/service.ts'
import type { AuthorizationService } from '../authorization/service.ts'
import type { ProjectAction } from '../authorization/policy.ts'
import type { StorageService } from '../storage/service.ts'

export type ServerToolScope={projectId:string;taskId:string;taskRunId:string;actorId:string;idempotencyKey:string}
export class ServerToolError extends Error{readonly code:string;constructor(code:string,message:string){super(message);this.code=code;this.name='ServerToolError'}}

/** Server counterpart to the frozen P08 Tool Registry. It accepts only registered names and never SQL from model output. */
export class ServerToolRegistry{
  readonly schemaVersion=1
  readonly names:readonly ServerToolName[]=['project_context.get','canvas.list','asset.list','canvas_object.create_text','canvas_object.generate_image','asset_specification.create','workflow.query','material.query','canvas_object.update','asset.create','asset_version.create','material_reference.create',...productionContextTools]
  private readonly authorization:AuthorizationService
  private readonly storage?:StorageService
  constructor(authorization:AuthorizationService,storage?:StorageService){this.authorization=authorization;this.storage=storage}
  get canStoreGeneratedAsset():boolean{return Boolean(this.storage)}
  async markGeneratedCommitted(projectId:string,materialId:string):Promise<void>{await this.storage?.markGeneratedCommitted(projectId,materialId)}

  readImage(client:PoolClient,projectId:string,materialId:string){
    if(!this.storage)throw new ServerToolError('STORAGE_UNAVAILABLE','Server object storage is not configured.')
    return this.storage.readImage(client,projectId,materialId)
  }

  saveCanvasImage(client:PoolClient,scope:ServerToolScope,bytes:Uint8Array){
    if(!this.storage)throw new ServerToolError('STORAGE_UNAVAILABLE','Server object storage is not configured.')
    return this.storage.saveGenerated(client,{projectId:scope.projectId,fileName:'canvas-image.png',mediaType:'image/png',bytes,source:{taskId:scope.taskId,taskRunId:scope.taskRunId,tool:'canvas_object.generate_image'}})
  }

  async execute(input:{tool:ServerToolName;parameters:unknown;scope:ServerToolScope;client:PoolClient;service:ServerModeService;generation?:CanvasGeneration;generatedImage?:{bytes:Uint8Array;revisedPrompt:string|null};canvasCandidates?:CanvasGenerationCandidate[]}):Promise<unknown>{
    const {tool,parameters,scope,client,service}=input
    if(!this.names.includes(tool)||!validateServerToolInput(tool,parameters))throw new ServerToolError('TOOL_INPUT','Tool name or parameters do not match Server Tool Registry schema version 1.')
    const action:ProjectAction=['canvas_object.create_text','canvas_object.generate_image','asset_specification.create','canvas_object.update','asset.create','asset_version.create','material_reference.create'].includes(tool)?'agent.execute':'agent.read'
    await this.authorization.authorizeProject(client,scope.actorId,scope.projectId,action,true)
    if(tool==='production_brief.get'||tool==='production_plan.get'||tool==='production_workflow.list'){
      const role=await this.authorization.authorizeProject(client,scope.actorId,scope.projectId,
        tool==='production_workflow.list'?'workflow.read':'production-plan.read',true)
      if(role!=='owner'&&role!=='editor')throw new ServerToolError('NOT_FOUND','Production context is unavailable.')
      try{
        if(tool==='production_workflow.list')return await productionWorkflowContext(client,service,scope.projectId,
          parameters as Parameters<typeof productionWorkflowContext>[3])
        const {planId,revision}=parameters as {planId:string;revision:number}
        const plans=new ProductionPlans(client,scope.projectId)
        return tool==='production_brief.get'?await plans.briefRevision(planId,revision):await plans.revisionContext(planId,revision)
      }catch(error){
        if(error instanceof ProductionPlanError)throw new ServerToolError(error.code,error.message)
        throw error
      }
    }
    if(tool==='project_context.get'){
      const result=await service.project(scope.projectId)
      return{project:{id:result.project.id,name:result.project.name,revision:result.project.revision},context:result.context}
    }
    if(tool==='canvas.list')return(await service.listCanvases(scope.projectId)).map(document=>({id:document.id,revision:document.revision,objectCount:document.objectIds.length}))
    if(tool==='asset.list')return(await service.listAssets(scope.projectId)).map(asset=>({id:asset.id,name:asset.name,type:asset.type,currentVersionId:asset.currentVersionId}))
    if(tool==='workflow.query'){
      const query=parameters as {resource:'definitions'|'executions';id:string|null}
      if(query.resource==='definitions'){
        const definitions=await service.listWorkflowDefinitions(scope.projectId),rows=query.id?definitions.filter(item=>item.id===query.id):definitions
        return rows.map(item=>({id:item.id,name:item.name,revision:item.revision,nodeCount:item.nodes.length,nodes:item.nodes.slice(0,40).map(node=>({id:node.id,type:node.type})),edges:item.edges.slice(0,80)}))
      }
      const executions=query.id?[await service.workflowExecution(scope.projectId,query.id)]:await service.workflowExecutions(scope.projectId)
      return executions.filter(item=>item&&'execution'in item||!query.id).map(item=>{
        const execution='execution'in item?item.execution:item
        const nodeRuns='nodeRuns'in item?item.nodeRuns:execution.nodeRuns??[]
        return{id:execution.id,workflowDefinitionId:execution.workflowDefinitionId,workflowRevision:execution.workflowRevision,status:execution.status,createdAt:execution.createdAt,completedAt:execution.completedAt,nodeRuns:nodeRuns.slice(0,80).map(node=>({id:node.id,nodeId:node.nodeId,status:node.status,attempts:node.attempts,error:node.error}))}
      })
    }
    if(tool==='material.query'){
      if(!this.storage)throw new ServerToolError('STORAGE_UNAVAILABLE','Server object storage is not configured.')
      const query=parameters as {materialId:string|null}
      return(await this.storage.listMaterials(client,scope.projectId,query.materialId??undefined)).map(material=>({projectId:material.projectId,materialId:material.materialId,originalFileName:material.originalFileName,mediaType:material.mediaType,sizeBytes:material.sizeBytes,sha256:material.sha256,storageState:material.storageState,createdAt:material.createdAt}))
    }
    const args=parameters as Record<string,unknown>
    const targetId=input.generation?.targetObjectId
    if(tool==='canvas_object.create_text'){
      const slot=input.generation?.type==='text'?input.generation.slots[0]:undefined
      const documentId=String(args.documentId)
      if(targetId)await client.query('SELECT id FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR UPDATE',[scope.projectId,documentId])
      const canvas=await service.canvas(scope.projectId,documentId)
      const object:CanvasObject={id:randomUUID(),projectId:scope.projectId,documentId,kind:'text' as const,position:{x:slot?.x??Number(args.x),y:slot?.y??Number(args.y)},size:{width:slot?.width??Number(args.width),height:slot?.height??Number(args.height)},content:{...(targetId?{name:'生成节点',result:true,generationNode:true}:{}),text:String(args.text).trim()},references:[],source:{kind:'task' as const,taskId:scope.taskId,taskRunId:scope.taskRunId},revision:1}
      const source=canvas.objects.find(item=>item.id===input.generation?.sourceObjectId)
      if(!targetId&&input.generation?.sourceObjectId&&!source)throw new ServerToolError('NOT_FOUND','来源图层已不存在。')
      const target=targetId?canvas.objects.find(item=>item.id===targetId):undefined
      if(targetId&&(!target||canvasNodeLifetime(target.content)!==input.generation?.targetLifetime||(input.generation?.replaceRunId?target.source.taskRunId!==input.generation.replaceRunId:readCanvasOutputDraft(target.content)?.type!=='text')))
        throw new ServerToolError('NOT_FOUND','生成节点已移除、恢复或已有结果，本次结果未写入。')
      if(target){
        object.id=target.id
        object.position=target.position
        object.size=target.size
        object.references=target.references
        if(target.content&&typeof target.content==='object'&&!Array.isArray(target.content)&&object.content&&typeof object.content==='object'&&!Array.isArray(object.content)){
          const {outputDraft:_,...previous}=target.content
          void _
          object.content={...previous,...object.content,name:previous.name??'生成节点'}
        }
      }
      const saved=await service.applyCanvas(scope.projectId,documentId,canvas.document.revision,{
        upsert:target||!source?[object]:[object,{...source,references:[...source.references,{objectId:object.id}]}],deleteIds:[],
      })
      return{kind:'canvas_object',id:object.id,documentId:saved.document.id,revision:saved.document.revision}
    }
    if(tool==='canvas_object.update'){
      const args=parameters as {documentId:string;objectId:string;text:string|null;x:number|null;y:number|null;width:number|null;height:number|null},canvas=await service.canvas(scope.projectId,args.documentId),old=canvas.objects.find(object=>object.id===args.objectId)
      if(!old||old.kind!=='text')throw new ServerToolError('NOT_FOUND','Text CanvasObject was not found in this project and document.')
      const content=old.content&&typeof old.content==='object'&&!Array.isArray(old.content)?old.content as Record<string,unknown>:{}
      const updated={...old,position:{...old.position,x:args.x??old.position.x,y:args.y??old.position.y},size:{...old.size,width:args.width??old.size.width,height:args.height??old.size.height},content:{...content,text:args.text??String(content.text??'')}}
      const saved=await service.applyCanvas(scope.projectId,args.documentId,canvas.document.revision,{upsert:canvas.objects.map(object=>object.id===old.id?updated:object),deleteIds:[]})
      return{kind:'canvas_object',id:old.id,documentId:saved.document.id,revision:saved.document.revision}
    }
    if(!this.storage)throw new ServerToolError('STORAGE_UNAVAILABLE','Server object storage is not configured.')
    if(tool==='asset.create'){
      const args=parameters as {name:string;type:string;description:string;tags:string[];usage:string;visualStyle:string;engine:string|null;constraints:string[];materialId:string},material=(await this.storage.listMaterials(client,scope.projectId,args.materialId))[0]
      if(!material)throw new ServerToolError('NOT_FOUND','Verified Material was not found in this project.')
      const created=await service.createAsset(scope.projectId,{name:args.name,type:args.type,description:args.description,tags:args.tags,material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},actual:material.actual,source:{kind:'task',taskId:scope.taskId,taskRunId:scope.taskRunId},specification:{usage:args.usage,visualStyle:args.visualStyle,target:{width:material.actual.width,height:material.actual.height,format:material.actual.format,engine:args.engine},constraints:args.constraints,referenceAssetIds:[]},changeNote:'Created by Agent Tool Registry'})
      const linked=await this.storage.linkVersion(client,scope.projectId,created.asset.id,created.version.id,material.materialId)
      return{kind:'asset_version',assetId:created.asset.id,versionId:created.version.id,materialId:linked.material.materialId}
    }
    if(tool==='asset_version.create'){
      const args=parameters as {assetId:string;materialId:string;changeNote:string},existing=await service.asset(scope.projectId,args.assetId),material=(await this.storage.listMaterials(client,scope.projectId,args.materialId))[0]
      if(!material)throw new ServerToolError('NOT_FOUND','Verified Material was not found in this project.')
      const result=await service.appendAssetVersion(scope.projectId,args.assetId,existing.asset.revision,{material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},actual:material.actual,source:{kind:'task',taskId:scope.taskId,taskRunId:scope.taskRunId},changeNote:args.changeNote})
      const linked=await this.storage.linkVersion(client,scope.projectId,args.assetId,result.version.id,material.materialId)
      return{kind:'asset_version',assetId:args.assetId,versionId:result.version.id,materialId:linked.material.materialId}
    }
    if(tool==='material_reference.create'){
      const args=parameters as {assetId:string;versionId:string;materialId:string},linked=await this.storage.linkVersion(client,scope.projectId,args.assetId,args.versionId,args.materialId)
      return{kind:'material_reference',id:linked.id,assetId:args.assetId,versionId:linked.versionId,materialId:linked.material.materialId}
    }
    if(tool==='canvas_object.generate_image'&&input.canvasCandidates){
      const candidates=input.canvasCandidates
      if(input.generation?.type!=='image'||candidates.length!==input.generation.slots.length)throw new ServerToolError('IMAGE_RESULT_REQUIRED','The image batch is incomplete.')
      return {kind:'canvas_image_candidates',candidates,materialId:candidates[0]?.materialId,materialIds:candidates.map(candidate=>candidate.materialId)}
    }
    if(!input.generatedImage)throw new ServerToolError('IMAGE_RESULT_REQUIRED','Asset creation requires a verified server generated image.')
    if(tool==='canvas_object.generate_image'){
      const documentId=String(args.documentId)
      if(targetId)await client.query('SELECT id FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR UPDATE',[scope.projectId,documentId])
      const canvas=await service.canvas(scope.projectId,documentId)
      const [slot]=input.generation?.type==='image'?input.generation.slots:reserveCanvasGeneration('image',1,canvas.objects.map(object=>({...object.position,...object.size}))).slots
      const source=canvas.objects.find(item=>item.id===input.generation?.sourceObjectId)
      if(!targetId&&input.generation?.sourceObjectId&&!source)throw new ServerToolError('NOT_FOUND','来源图层已不存在。')
      const target=targetId?canvas.objects.find(item=>item.id===targetId):undefined
      if(targetId&&(!target||canvasNodeLifetime(target.content)!==input.generation?.targetLifetime||(input.generation?.replaceRunId?target.source.taskRunId!==input.generation.replaceRunId:readCanvasOutputDraft(target.content)?.type!=='image')))
        throw new ServerToolError('NOT_FOUND','生成节点已移除、恢复或已有结果，本次结果未写入。')
      const material=await this.saveCanvasImage(client,scope,input.generatedImage.bytes)
      const object:CanvasObject={id:randomUUID(),projectId:scope.projectId,documentId,kind:'image' as const,
        position:{x:slot!.x,y:slot!.y},size:{width:slot!.width,height:slot!.height},
        content:{name:targetId?'生成节点':String(args.name).trim(),material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},result:true,...(targetId?{generationNode:true}:{})},
        references:[],source:{kind:'task' as const,taskId:scope.taskId,taskRunId:scope.taskRunId},revision:1}
      if(target){
        object.id=target.id
        object.position=target.position
        object.size=target.size
        object.references=target.references
        if(target.content&&typeof target.content==='object'&&!Array.isArray(target.content)&&object.content&&typeof object.content==='object'&&!Array.isArray(object.content)){
          const {outputDraft:_,...previous}=target.content
          void _
          object.content={...previous,...object.content,name:previous.name??'生成节点'}
        }
      }
      const saved=await service.applyCanvas(scope.projectId,documentId,canvas.document.revision,{
        upsert:target||!source?[object]:[object,{...source,references:[...source.references,{objectId:object.id}]}],deleteIds:[],
      })
      return {kind:'canvas_object',id:object.id,objectIds:[object.id],documentId,revision:saved.document.revision,materialId:material.materialId,materialIds:[material.materialId]}
    }
    const name=String(args.name).trim(),specification={usage:String(args.usage),visualStyle:String(args.visualStyle),target:{width:null,height:null,format:'json',engine:args.engine as string|null},constraints:args.constraints as string[],referenceAssetIds:[]}
    specification.target.format='png'
    const material=await this.storage.saveGenerated(client,{projectId:scope.projectId,fileName:`${name.replace(/[^a-zA-Z0-9_-]+/g,'-').slice(0,80)||'generated-asset'}.png`,mediaType:'image/png',bytes:input.generatedImage.bytes,source:{taskId:scope.taskId,taskRunId:scope.taskRunId,tool:'asset_specification.create',schemaVersion:this.schemaVersion,revisedPrompt:input.generatedImage.revisedPrompt}})
    const created=await service.createAsset(scope.projectId,{name,type:'generated',description:'',tags:[],material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},actual:material.actual,source:{kind:'task',taskId:scope.taskId,taskRunId:scope.taskRunId},specification,changeNote:'Created by Agent Tool Registry'})
    await this.storage.linkVersion(client,scope.projectId,created.asset.id,created.version.id,material.materialId)
    return{kind:'asset_version',assetId:created.asset.id,versionId:created.version.id,materialId:material.materialId}
  }
}
