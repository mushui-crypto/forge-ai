import {normalizeSkill, validateSkillInput} from '../asset-skills/contract.ts'
import {runAssetWorker} from '../asset-skills/worker-client.ts'
import type {readMultiviewLayers} from '../asset-skills/bundle.ts'
import { ProductionPlanError, ProductionPlans } from '../production-plans/service.ts'
import { productionWorkflowContext } from './production-context.ts'
import type {CanvasObject} from '../../../../src/infrastructure/repository/domain.ts'
import type {Json} from '../../../../src/infrastructure/repository/contract.ts'
import {canvasNodeLifetime,readCanvasOutputDraft} from '../../../../src/infrastructure/repository/canvas-generation.ts'
import { canvasImageMaterialId } from './canvas-inputs.ts'
import { canvasImageSize,reserveCanvasGeneration, type CanvasGeneration, type CanvasGenerationCandidate } from '../../../../src/infrastructure/repository/canvas-generation.ts'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { ServerToolName } from './server-tool-contract.ts'
import { productionContextTools, validateServerToolInput } from './server-tool-contract.ts'
import type { ServerModeService } from '../server-mode/service.ts'
import type { AuthorizationService } from '../authorization/service.ts'
import type { ProjectAction } from '../authorization/policy.ts'
import type { StorageService } from '../storage/service.ts'

export type ServerToolScope={projectId:string;taskId:string;taskRunId:string;actorId:string;idempotencyKey:string}
const toJson=(value:unknown):Json=>value===undefined?null:JSON.parse(JSON.stringify(value)) as Json
type MultiviewLayer=Awaited<ReturnType<typeof readMultiviewLayers>>[number]
export class ServerToolError extends Error{readonly code:string;constructor(code:string,message:string){super(message);this.code=code;this.name='ServerToolError'}}

/** Server counterpart to the frozen P08 Tool Registry. It accepts only registered names and never SQL from model output. */
export class ServerToolRegistry{
  readonly schemaVersion=1
  readonly names:readonly ServerToolName[]=['asset_skill.execute','project_context.get','canvas.list','asset.list','canvas_object.create_text','canvas_object.generate_image','asset_specification.create','workflow.query','material.query','canvas_object.update','asset.create','asset_version.create','material_reference.create',...productionContextTools]
  private readonly authorization:AuthorizationService
  private readonly storage?:StorageService
  constructor(authorization:AuthorizationService,storage?:StorageService){this.authorization=authorization;this.storage=storage}
  get canStoreGeneratedAsset():boolean{return Boolean(this.storage)}
  async markGeneratedCommitted(projectId:string,materialId:string):Promise<void>{await this.storage?.markGeneratedCommitted(projectId,materialId)}

  readImage(client:PoolClient,projectId:string,materialId:string){
    if(!this.storage)throw new ServerToolError('STORAGE_UNAVAILABLE','Server object storage is not configured.')
    return this.storage.readImage(client,projectId,materialId)
  }
  readGeneratedBundle(client:PoolClient,projectId:string,materialId:string){
    if(!this.storage)throw new ServerToolError('STORAGE_UNAVAILABLE','Server object storage is not configured.')
    return this.storage.readGeneratedBundle(client,projectId,materialId)
  }

  saveCanvasImage(client:PoolClient,scope:ServerToolScope,bytes:Uint8Array){
    if(!this.storage)throw new ServerToolError('STORAGE_UNAVAILABLE','Server object storage is not configured.')
    return this.storage.saveGenerated(client,{projectId:scope.projectId,fileName:'canvas-image.png',mediaType:'image/png',bytes,source:{taskId:scope.taskId,taskRunId:scope.taskRunId,tool:'canvas_object.generate_image'}})
  }

  async readAssetSkillSource(client:PoolClient, service:ServerModeService, scope:ServerToolScope, parameters:Record<string,unknown>){
    if(!validateSkillInput(parameters))throw new ServerToolError('TOOL_INPUT','Asset Skill input is invalid.')
    await this.authorization.authorizeProject(client,scope.actorId,scope.projectId,'agent.execute',true)
    await this.authorization.authorizeProject(client,scope.actorId,scope.projectId,'asset.write',true)
    const canvasId=typeof parameters.canvas_id==='string'?parameters.canvas_id:undefined
    if(canvasId)await this.authorization.authorizeProject(client,scope.actorId,scope.projectId,'canvas.write',true)
    const canvas=canvasId?await service.canvas(scope.projectId,canvasId):undefined
    const assetId=String(parameters.source_asset_id??parameters.source_canvas_object_id)
    let sourceVersionId:string|undefined,materialId:string|undefined
    if(parameters.source_asset_id){
      const {asset,versions}=await service.asset(scope.projectId,assetId)
      sourceVersionId=typeof parameters.source_asset_version_id==='string'?parameters.source_asset_version_id:asset.currentVersionId
      const material=versions.find(version=>version.id===sourceVersionId)?.material
      if(asset.deletedAt||!material||material.mock)throw new ServerToolError('NOT_FOUND','Verified source asset is unavailable.')
      materialId=material.id
    }else if(!parameters.direction){
      materialId=canvasImageMaterialId(canvas?.objects.find(object=>object.id===assetId))
    }
    let repair:undefined|{direction:string;baseAssetId:string;baseVersionId:string;characterGroupId:string;baseBundle:Uint8Array;repairNotes?:string}
    if(typeof parameters.direction==='string'){
      const baseAssetId=String(parameters.base_asset_id),baseVersionId=String(parameters.base_version_id),groupId=String(parameters.character_group_id)
      const group=canvas?.objects.find(object=>object.id===groupId&&object.kind==='result')
      const groupContent=group?.content&&typeof group.content==='object'&&!Array.isArray(group.content)?group.content as Record<string,unknown>:{}
      const preview=groupContent.characterPreview&&typeof groupContent.characterPreview==='object'&&!Array.isArray(groupContent.characterPreview)?groupContent.characterPreview as Record<string,unknown>:{}
      if(!canvas||!group||preview.output_asset_id!==baseAssetId||(parameters.source_asset_id?preview.source_asset_id!==assetId||preview.source_asset_version_id!==sourceVersionId:preview.source_canvas_object_id!==assetId))
        throw new ServerToolError('NOT_FOUND','八方向画布组与指定源资产/候选资产不匹配。')
      if(!parameters.source_asset_id){
        if(typeof preview.source_material_id!=='string')throw new ServerToolError('NOT_FOUND','原始参考图片未固定，无法修复这个方向。')
        materialId=preview.source_material_id
      }
      const base=await service.asset(scope.projectId,baseAssetId),baseVersion=base.versions.find(version=>version.id===baseVersionId)
      const linked=base.versionMaterials[baseVersionId] as Array<{materialId?:string;mediaType?:string;storageState?:string}>|undefined
      const archive=linked?.find(item=>item.mediaType==='application/zip'&&['verified','referenced'].includes(item.storageState??''))
      if(base.asset.deletedAt||!baseVersion||!archive?.materialId)throw new ServerToolError('NOT_FOUND','指定基准版本或方向归档不可用。')
      const savedBundle=await this.readGeneratedBundle(client,scope.projectId,archive.materialId)
      repair={direction:parameters.direction,baseAssetId,baseVersionId,characterGroupId:groupId,baseBundle:savedBundle.bytes,
        ...(typeof parameters.repair_notes==='string'?{repairNotes:parameters.repair_notes}:{})}
    }
    if(!materialId)throw new ServerToolError('NOT_FOUND','Verified canvas image is unavailable.')
    const source=await this.readImage(client,scope.projectId,materialId)
    const sourceIdentity={projectId:scope.projectId,sourceKind:parameters.source_asset_id?'asset' as const:'canvas' as const,
      sourceId:assetId,versionId:sourceVersionId??null,canvasId:canvasId??null,materialId}
    return {assetId,materialId,sourceIdentity,skill:normalizeSkill(parameters.skill)!,intent:String(parameters.intent),bytes:source.bytes,...(repair?{repair}:{})}
  }

  async execute(input:{tool:ServerToolName;parameters:unknown;scope:ServerToolScope;client:PoolClient;service:ServerModeService;generation?:CanvasGeneration;imageRatio?:number;generatedImage?:{bytes:Uint8Array;revisedPrompt:string|null};assetSkill?:Awaited<ReturnType<typeof runAssetWorker>>&{sourceMaterialId?:string};canvasCandidates?:CanvasGenerationCandidate[]}):Promise<unknown>{
    const {tool,parameters,scope,client,service}=input
    if(!this.names.includes(tool)||!validateServerToolInput(tool,parameters))throw new ServerToolError('TOOL_INPUT','Tool name or parameters do not match Server Tool Registry schema version 1.')
    const action:ProjectAction=['asset_skill.execute','canvas_object.create_text','canvas_object.generate_image','asset_specification.create','canvas_object.update','asset.create','asset_version.create','material_reference.create'].includes(tool)?'agent.execute':'agent.read'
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
    if(tool==='asset_skill.execute'){
      await this.authorization.authorizeProject(client,scope.actorId,scope.projectId,'asset.write',true)
      if(!input.assetSkill)throw new ServerToolError('ASSET_RESULT_REQUIRED','Asset Skill result is unavailable.')
      if(args.source_canvas_object_id&&!args.direction&&!input.assetSkill.sourceMaterialId)throw new ServerToolError('ASSET_RESULT_REQUIRED','Original canvas material is missing.')
      const {preview,bundle,manifest,layers,width,height}=input.assetSkill
      if(typeof args.direction==='string'){
        const direction=args.direction,baseAssetId=String(args.base_asset_id),baseVersionId=String(args.base_version_id),groupId=String(args.character_group_id)
        const canvasId=String(args.canvas_id),canvas=await service.canvas(scope.projectId,canvasId),group=canvas.objects.find(object=>object.id===groupId&&object.kind==='result')
        const groupContent=group?.content&&typeof group.content==='object'&&!Array.isArray(group.content)?group.content as Record<string,unknown>:{}
        const prior=groupContent.characterPreview&&typeof groupContent.characterPreview==='object'&&!Array.isArray(groupContent.characterPreview)?groupContent.characterPreview as Record<string,unknown>:{}
        if(!group||prior.output_asset_id!==baseAssetId)throw new ServerToolError('NOT_FOUND','八方向画布组已不存在或资产版本已改变。')
        const directionLayer=layers.find((layer):layer is MultiviewLayer=>'direction'in layer&&layer.direction===direction)
        if(!directionLayer)throw new ServerToolError('ASSET_RESULT_REQUIRED','指定方向图层缺失。')
        const source={kind:'task' as const,taskId:scope.taskId,taskRunId:scope.taskRunId}
        const previewMaterial=await this.storage.saveGenerated(client,{projectId:scope.projectId,fileName:`${direction}-candidate-contact-sheet.png`,mediaType:'image/png',bytes:preview,source})
        const archive=await this.storage.saveGenerated(client,{projectId:scope.projectId,fileName:`${direction}-candidate-assets.zip`,mediaType:'application/zip',bytes:bundle,source})
        const directionMaterial=await this.storage.saveGenerated(client,{projectId:scope.projectId,fileName:`${direction}.png`,mediaType:'image/png',bytes:directionLayer.bytes,source})
        const asset=await service.asset(scope.projectId,baseAssetId),parent=asset.versions.find(version=>version.id===baseVersionId)
        if(!parent)throw new ServerToolError('NOT_FOUND','基准 AssetVersion 不存在。')
        const saved=await service.appendAssetVersion(scope.projectId,baseAssetId,asset.asset.revision,{material:{id:previewMaterial.materialId,uri:previewMaterial.uri,mediaType:previewMaterial.mediaType,mock:false},actual:previewMaterial.actual,
          source,changeNote:`Skill 01 · ${direction} 候选修复`,selectCurrent:false,parentVersionId:baseVersionId})
        for(const material of [previewMaterial,archive,directionMaterial])await this.storage.linkVersion(client,scope.projectId,baseAssetId,saved.version.id,material.materialId)
        const status=directionLayer.reviewStatus,report=manifest.provenance&&typeof manifest.provenance==='object'?manifest.provenance as Record<string,unknown>:{},repairMetrics=report.repair_metrics&&typeof report.repair_metrics==='object'?report.repair_metrics as Record<string,unknown>:report,candidates=prior.candidates&&typeof prior.candidates==='object'&&!Array.isArray(prior.candidates)?prior.candidates as Record<string,unknown[]>:{}
        const history=Array.isArray(candidates[direction])?candidates[direction] as unknown[]:[]
        const candidate={direction,status,version_id:saved.version.id,parent_version_id:baseVersionId,preview_uri:previewMaterial.uri,direction_uri:directionMaterial.uri,
          preview_material_id:previewMaterial.materialId,direction_material_id:directionMaterial.materialId,archive_material_id:archive.materialId,
          keypoints:directionLayer.keypoints,normalized_bounds:directionLayer.normalizedBounds,model_checks:directionLayer.modelChecks,yaw_deg:directionLayer.yawDeg,
          created_at:new Date().toISOString(),image_calls:typeof repairMetrics.image_call_count==='number'?repairMetrics.image_call_count:0,
          vision_calls:typeof repairMetrics.vision_call_count==='number'?repairMetrics.vision_call_count:1,image_tokens:typeof repairMetrics.image_token_total==='number'?repairMetrics.image_token_total:null,
          provider_cost:{amount:null,currency:null,status:'unknown'},elapsed_ms:typeof repairMetrics.elapsed_ms==='number'?repairMetrics.elapsed_ms:null,adopted:false,
          consistency_report:manifest.profile?.observations?.consistency_report??null,checks:manifest.checks??[],issues:manifest.issues??[]}
        candidates[direction]=[...history,candidate].slice(-20)
        const updatedPreview={...prior,candidates,baseline_report:prior.baseline_report??{
          consistency_report:prior.consistency_report??null,checks:prior.checks??[],issues:prior.issues??[],
        }}
        const updatedGroup={...group,content:{...groupContent,characterPreview:toJson(updatedPreview)}}
        await service.applyCanvas(scope.projectId,canvasId,canvas.document.revision,{upsert:[updatedGroup],deleteIds:[]})
        return{kind:'asset_version_candidate',assetId:baseAssetId,versionId:saved.version.id,parentVersionId:baseVersionId,direction,status,
          materialId:previewMaterial.materialId,materialIds:[previewMaterial.materialId,archive.materialId,directionMaterial.materialId],
          previewMaterialId:previewMaterial.materialId,directionMaterialId:directionMaterial.materialId,archiveMaterialId:archive.materialId,
          imageCalls:candidate.image_calls,elapsedMs:candidate.elapsed_ms,canvasGroupId:groupId}
      }
      const name=manifest.skill==='character-multiview'?'角色八方向':manifest.skill==='game-ui-layer-reconstruction'?'游戏界面图层':'人物图层拆分'
      const type=manifest.skill==='game-ui-layer-reconstruction'?'ui':'character'
      const characterPreview:Record<string,unknown>|undefined=manifest.skill==='character-multiview'?{
        schema_version:'0.5',reference_spec:manifest.profile?.observations?.character_reference_spec??null,
        consistency_report:manifest.profile?.observations?.consistency_report??null,
        checks:manifest.checks??[],issues:manifest.issues??[],layout:'4x2',directions:manifest.profile?.observations?.consistency_report?.view_statuses??[],
        source_asset_id:args.source_asset_id??null,...(args.source_canvas_object_id?{source_canvas_object_id:args.source_canvas_object_id,source_material_id:input.assetSkill.sourceMaterialId}:{}),source_asset_version_id:typeof args.source_asset_version_id==='string'?args.source_asset_version_id:null,
        output_asset_id:null,output_version_id:null,candidates:{},history:{},
      }:undefined
      const source={kind:'task' as const,taskId:scope.taskId,taskRunId:scope.taskRunId}
      const saved=await this.storage.saveGenerated(client,{projectId:scope.projectId,fileName:'asset-skill.png',mediaType:'image/png',bytes:preview,source})
      const archive=await this.storage.saveGenerated(client,{projectId:scope.projectId,fileName:'asset-skill.zip',mediaType:'application/zip',bytes:bundle,source})
      const created=await service.createAsset(scope.projectId,{name,type,description:'',tags:[],
        material:{id:saved.materialId,uri:saved.uri,mediaType:saved.mediaType,mock:false},actual:saved.actual,source,
        specification:{usage:name,visualStyle:'',target:{width:saved.actual.width,height:saved.actual.height,format:'png',engine:null},constraints:[],referenceAssetIds:args.source_asset_id?[String(args.source_asset_id)]:[]},
        changeNote:'Asset Skill v0.3'})
      if(characterPreview){characterPreview.output_asset_id=created.asset.id;characterPreview.output_version_id=created.version.id}
      for(const material of [saved,archive])await this.storage.linkVersion(client,scope.projectId,created.asset.id,created.version.id,material.materialId)
      const materialIds=[saved.materialId,archive.materialId]
      let canvasGroupId:string|undefined
      if(typeof args.canvas_id==='string' && layers.length){
        await this.authorization.authorizeProject(client,scope.actorId,scope.projectId,'canvas.write',true)
        const documentId=args.canvas_id
        await client.query('SELECT id FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR UPDATE',[scope.projectId,documentId])
        const canvas=await service.canvas(scope.projectId,documentId)
        const widthOnCanvas=Math.min(width,512), scale=widthOnCanvas/width
        const x=Math.max(0,...canvas.objects.map(object=>object.position.x+object.size.width))+32, y=32
        const groupId=randomUUID()
        canvasGroupId=groupId
        const base={projectId:scope.projectId,documentId,source,revision:1,references:[]}
        const upsert:CanvasObject[]=[{...base,id:groupId,kind:'result',position:{x,y},size:{width:widthOnCanvas,height:height*scale},
          content:{name,container:'group',...(characterPreview?{characterPreview:toJson(characterPreview)}: {})}}]
        const initialDirectionHistory:Record<string,unknown[]>={}
        for(const layer of layers){
          const objectId=randomUUID()
          const material=await this.storage.saveGenerated(client,{projectId:scope.projectId,fileName:`${layer.id}.png`,mediaType:'image/png',
            bytes:layer.bytes,source,owner:{type:'canvas_object',id:objectId}})
          const {bounds,pivot}=layer
          const viewLayer='direction'in layer&&typeof layer.direction==='string'?layer as unknown as {
            direction:string;yawDeg:number;keypoints:unknown;reviewStatus:'passed'|'needs_review';normalizedBounds:unknown;modelChecks:unknown
          }:undefined
          const characterLayerContent:Record<string,Json>={}
          if(viewLayer)Object.assign(characterLayerContent,{characterDirection:viewLayer.direction,characterYawDeg:viewLayer.yawDeg,
            characterKeypoints:toJson(viewLayer.keypoints),characterReviewStatus:viewLayer.reviewStatus,
            characterNormalizedBounds:toJson(viewLayer.normalizedBounds),characterModelChecks:toJson(viewLayer.modelChecks)})
          materialIds.push(material.materialId)
          await this.storage.linkVersion(client,scope.projectId,created.asset.id,created.version.id,material.materialId)
          if(viewLayer&&characterPreview){
            const provenance=manifest.provenance&&typeof manifest.provenance==='object'?manifest.provenance as Record<string,unknown>:{}
            initialDirectionHistory[viewLayer.direction]=[{direction:viewLayer.direction,version_id:created.version.id,parent_version_id:null,direction_material_id:material.materialId,
              preview_material_id:saved.materialId,archive_material_id:archive.materialId,status:viewLayer.reviewStatus,baseline:true,adopted:true,created_at:created.version.createdAt,
              keypoints:viewLayer.keypoints,normalized_bounds:viewLayer.normalizedBounds,model_checks:viewLayer.modelChecks,
              image_calls:provenance.image_call_count??0,vision_calls:provenance.vision_call_count??0,image_tokens:provenance.image_token_total??null,elapsed_ms:provenance.elapsed_ms??null}]
          }
          const content:Record<string,Json>={name:layer.name,parentId:groupId,characterPivotPx:pivot,locked:layer.locked,result:true,
            ...characterLayerContent,material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false}}
          upsert.push({...base,id:objectId,kind:'image',position:{x:x+bounds.x*scale,y:y+bounds.y*scale},
            size:{width:bounds.width*scale,height:bounds.height*scale},
            content})
        }
        if(characterPreview&&upsert[0]){
          const group=upsert[0],groupData=group.content&&typeof group.content==='object'&&!Array.isArray(group.content)?group.content as Record<string,Json>:{}
          upsert[0]={...group,content:{...groupData,characterPreview:toJson({...characterPreview,candidates:initialDirectionHistory})}}
        }
        await service.applyCanvas(scope.projectId,documentId,canvas.document.revision,{upsert,deleteIds:[]})
      }
      return {kind:'asset_version',id:created.version.id,assetId:created.asset.id,versionId:created.version.id,
        materialId:saved.materialId,materialIds,bundleMaterialId:archive.materialId,manifest,canvasGroupId}
    }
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
      return {kind:'canvas_image_candidates',documentId:String(args.documentId),candidates,materialId:candidates[0]?.materialId,materialIds:candidates.map(candidate=>candidate.materialId)}
    }
    if(!input.generatedImage)throw new ServerToolError('IMAGE_RESULT_REQUIRED','Asset creation requires a verified server generated image.')
    if(tool==='canvas_object.generate_image'){
      const documentId=String(args.documentId)
      if(targetId)await client.query('SELECT id FROM canvas_documents WHERE project_id=$1 AND id=$2 FOR UPDATE',[scope.projectId,documentId])
      const canvas=await service.canvas(scope.projectId,documentId)
      const reserved=input.generation?.type==='image'?input.generation.slots[0]:undefined
      const slot=reserved?{...reserved,...(input.imageRatio?canvasImageSize(input.imageRatio):{})}:
        reserveCanvasGeneration('image',1,canvas.objects.map(object=>({...object.position,...object.size})),input.imageRatio).slots[0]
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
      return {kind:'canvas_object',id:object.id,objectIds:[object.id],documentId,revision:saved.document.revision,name:object.content&&typeof object.content==='object'&&!Array.isArray(object.content)?object.content.name:null,...object.size,materialId:material.materialId,materialIds:[material.materialId]}
    }
    const name=String(args.name).trim(),specification={usage:String(args.usage),visualStyle:String(args.visualStyle),target:{width:null,height:null,format:'json',engine:args.engine as string|null},constraints:args.constraints as string[],referenceAssetIds:[]}
    specification.target.format='png'
    const material=await this.storage.saveGenerated(client,{projectId:scope.projectId,fileName:`${name.replace(/[^a-zA-Z0-9_-]+/g,'-').slice(0,80)||'generated-asset'}.png`,mediaType:'image/png',bytes:input.generatedImage.bytes,source:{taskId:scope.taskId,taskRunId:scope.taskRunId,tool:'asset_specification.create',schemaVersion:this.schemaVersion,revisedPrompt:input.generatedImage.revisedPrompt}})
    const created=await service.createAsset(scope.projectId,{name,type:'generated',description:'',tags:[],material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},actual:material.actual,source:{kind:'task',taskId:scope.taskId,taskRunId:scope.taskRunId},specification,changeNote:'Created by Agent Tool Registry'})
    await this.storage.linkVersion(client,scope.projectId,created.asset.id,created.version.id,material.materialId)
    return{kind:'asset_version',assetId:created.asset.id,versionId:created.version.id,materialId:material.materialId}
  }
}
