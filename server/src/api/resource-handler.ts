import type { RecordRequestRoute } from './request-route.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { PoolClient } from 'pg'
import type { ProjectAction, ProjectRole, ScopedResource } from '../modules/authorization/policy.ts'
import type { SecurityAuditService } from '../modules/authorization/security-audit.ts'
import type { ServerModeService } from '../modules/server-mode/service.ts'
import type { createPostgresRepositories } from '../persistence/postgres.ts'
import type { ObjectStorageProvider } from '../modules/storage/provider.ts'
import { StorageError, StorageService } from '../modules/storage/service.ts'
import { decodeKeysetCursor } from '../shared/keyset-cursor.ts'
import { BusinessApiError } from './business-error.ts'

// The router owns authentication, transaction lifetime, membership locks and audit.
// These capabilities reuse that owner; handlers only orchestrate this resource domain.
type Read = (action:ProjectAction,resource?:ScopedResource,id?:string,parentId?:string)=>Promise<ProjectRole>
type Write = <T>(action:ProjectAction,resourceType:string,id:string|null,
  operation:(service:ServerModeService,repositories:ReturnType<typeof createPostgresRepositories>,audit:SecurityAuditService,client:PoolClient)=>Promise<T>)=>Promise<T>
type ResourceRequest = {
  request:IncomingMessage; path:string; method:string; tail:string[]; body:Record<string,unknown>
  projectId:string; actor:{userId:string}; key:string|undefined
}
type ResourceCapabilities = {
  svc:Pick<ServerModeService,'projectAssetSummary'|'listActiveAssetPage'|'asset'|'assetVersion'>
  read:Read; write:Write; readClient:PoolClient|undefined
  requireStorage:()=>StorageService; storageProvider:Pick<ObjectStorageProvider,'delete'>|null
  authorizeResource:(client:PoolClient,resource:ScopedResource,id:string,parentId?:string)=>Promise<boolean>
  authorizeCanvasWrite:(client:PoolClient)=>Promise<ProjectRole>
}
type ResourceResult = {matched:false}|{matched:true;status:number;data:unknown}

function pageLimit(params:URLSearchParams):number {
  const value=params.get('limit')
  if(value===null)return 50
  if(!/^[1-9]\d*$/.test(value)||Number(value)>50)throw new BusinessApiError(422,'VALIDATION','分页数量须为 1 到 50。')
  return Number(value)
}
function pageCursor(params:URLSearchParams){
  try{return decodeKeysetCursor(params.get('cursor'))}
  catch{throw new BusinessApiError(422,'INVALID_CURSOR','分页游标无效，请刷新列表后重试。')}
}
function assetQuery(params:URLSearchParams):string {
  const query=(params.get('q')??'').trim()
  if(query.length>120)throw new BusinessApiError(422,'VALIDATION','搜索内容过长。')
  return query
}

export async function handleWorkspaceAssets(
  {request,path,method,parts,userId}: {request:IncomingMessage;path:string;method:string;parts:string[];userId:string},
  svc:Pick<ServerModeService,'listRecentWorkspaceAssets'|'listWorkspaceAssetPage'>,
  authorizeProject:(projectId:string)=>Promise<ProjectRole>,
  recordRoute:RecordRequestRoute=()=>{},
):Promise<{matched:true;status:number;data:unknown}> {
  recordRoute(parts[4]==='recent'?'/api/v1/library/assets/recent':'/api/v1/library/assets')
  if(method!=='GET')throw new BusinessApiError(404,'NOT_FOUND','Resource not found.')
  const params=new URL(request.url||path,'http://localhost').searchParams
  const scopedProject=params.get('projectId')
  if(scopedProject)await authorizeProject(scopedProject)
  const result=parts[4]==='recent'
    ? {items:await svc.listRecentWorkspaceAssets(userId,4)}
    : await svc.listWorkspaceAssetPage(userId,scopedProject,pageCursor(params),pageLimit(params),assetQuery(params))
  return {matched:true,status:200,data:result}
}

export async function handleProjectResources(
  {request,path,method,tail,body,projectId,actor,key}:ResourceRequest,
  {svc,read,write,readClient,requireStorage,storageProvider,authorizeResource,authorizeCanvasWrite}:ResourceCapabilities,
  recordRoute:RecordRequestRoute=()=>{},
):Promise<ResourceResult> {
  let result:unknown,status=200
  if(tail[0]==='assets'&&tail[1]==='summary'&&tail.length===2&&method==='GET'){recordRoute('/api/v1/projects/:projectId/assets/summary');
    await read('asset.read')
    result=await svc.projectAssetSummary(projectId,4)
  }
  else if(tail[0]==='assets'&&tail.length===1&&method==='GET'){recordRoute('/api/v1/projects/:projectId/assets');
    await read('asset.read')
    const params=new URL(request.url||path,'http://localhost').searchParams
    const page=await svc.listActiveAssetPage(projectId,pageCursor(params),pageLimit(params),assetQuery(params))
    result=params.has('paged')||!params.has('limit')&&!params.has('cursor')?{...page,assets:page.items}:page
  }
  else if(tail[0]==='assets'&&tail.length===1&&method==='POST'){recordRoute('/api/v1/projects/:projectId/assets');
    const source=body.source&&typeof body.source==='object'&&!Array.isArray(body.source)?body.source as Record<string,unknown>:{kind:'manual'}
    const specification=body.specification&&typeof body.specification==='object'&&!Array.isArray(body.specification)?body.specification as Record<string,unknown>:{}
    const requestInput={name:body.name,type:body.type??'generated',description:body.description,tags:body.tags,materialId:body.materialId,source,specification,changeNote:body.changeNote??'Asset created'}
    const inputHash=createHash('sha256').update(JSON.stringify(requestInput)).digest('hex')
    result=await write('asset.write','asset-create',null,async(service,repositories,_audit,client)=>{
      const prior=await repositories.journal.findReceipt(projectId,'ServerModeApi','asset.create',key!)
      if(prior){if(prior.payload_hash!==inputHash)throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.');return prior.result_snapshot}
      if(typeof requestInput.materialId!=='string'||typeof requestInput.name!=='string'||!requestInput.name.trim())throw new BusinessApiError(422,'VALIDATION','Asset name and project Material ID are required.')
      if(requestInput.type!==undefined&&typeof requestInput.type!=='string'||requestInput.description!==undefined&&typeof requestInput.description!=='string'||requestInput.tags!==undefined&&(!Array.isArray(requestInput.tags)||requestInput.tags.some(tag=>typeof tag!=='string'))||typeof requestInput.changeNote!=='string'||!['manual','task'].includes(String(source.kind)))throw new BusinessApiError(422,'VALIDATION','Asset metadata or source is invalid.')
      const material=(await requireStorage().get(client,projectId,requestInput.materialId)).material
      const target:Record<string,unknown>=specification.target&&typeof specification.target==='object'&&!Array.isArray(specification.target)?specification.target as Record<string,unknown>:{}
      const spec={usage:specification.usage,visualStyle:specification.visualStyle,target:{width:target.width,height:target.height,format:target.format,engine:target.engine},constraints:specification.constraints,referenceAssetIds:specification.referenceAssetIds}
      const validDimension=(value:unknown)=>value===null||typeof value==='number'&&Number.isFinite(value)&&value>0
      if(typeof spec.usage!=='string'||typeof spec.visualStyle!=='string'||!validDimension(target.width)||!validDimension(target.height)||!(target.format===null||typeof target.format==='string')||!(target.engine===null||typeof target.engine==='string')||!Array.isArray(spec.constraints)||spec.constraints.some(item=>typeof item!=='string')||!Array.isArray(spec.referenceAssetIds))throw new BusinessApiError(422,'VALIDATION','Asset specification is invalid.')
      for(const referenceId of spec.referenceAssetIds)if(typeof referenceId!=='string'||!await authorizeResource(client,'assets',referenceId))throw new BusinessApiError(404,'NOT_FOUND','Referenced Asset not found in this project.')
      let safeSource:Record<string,unknown>={kind:'manual'}
      if(source.kind==='task'){
        if(typeof source.taskId!=='string'||typeof source.taskRunId!=='string'||!await authorizeResource(client,'tasks',source.taskId))throw new BusinessApiError(404,'NOT_FOUND','Task source not found in this project.')
        const run=await client.query('SELECT 1 FROM task_runs WHERE project_id=$1 AND task_id=$2 AND id=$3',[projectId,source.taskId,source.taskRunId]);if(!run.rowCount)throw new BusinessApiError(404,'NOT_FOUND','TaskRun source not found in this project.')
        safeSource={kind:'task',taskId:source.taskId,taskRunId:source.taskRunId}
      }
      const created=await service.createAsset(projectId,{name:requestInput.name,type:String(requestInput.type),...(typeof requestInput.description==='string'?{description:requestInput.description}:{}),...(Array.isArray(requestInput.tags)?{tags:requestInput.tags.filter((tag):tag is string=>typeof tag==='string')}:{}),material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},actual:material.actual,source:safeSource,specification:spec as never,changeNote:String(requestInput.changeNote)})
      await requireStorage().linkVersion(client,projectId,created.asset.id,created.version.id,material.materialId)
      const output={...created,material}
      await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName:'asset.create',actorId:actor.userId,idempotencyKey:key!,payloadHash:inputHash,resultSnapshot:output,committedAt:new Date().toISOString()})
      return output
    });status=201
  }
  else if(tail[0]==='assets'&&tail.length===2&&method==='GET'){recordRoute('/api/v1/projects/:projectId/assets/:assetId');await read('asset.read','assets',tail[1]);result=await svc.asset(projectId,tail[1]!)}
  else if(tail[0]==='assets'&&tail[2]==='versions'&&method==='POST'&&(tail.length===3||tail.length===4&&tail[3]==='material-set')){recordRoute(tail.length===4?'/api/v1/projects/:projectId/assets/:assetId/versions/material-set':'/api/v1/projects/:projectId/assets/:assetId/versions');
    const replaceMaterials=tail[3]==='material-set'
    const source=body.source&&typeof body.source==='object'&&!Array.isArray(body.source)?body.source as Record<string,unknown>:{kind:'manual'}
    const requestInput={expectedRevision:body.expectedRevision,materialId:body.materialId,source,changeNote:body.changeNote,...(replaceMaterials?{materialIds:body.materialIds}:{})}
    const inputHash=createHash('sha256').update(JSON.stringify({assetId:tail[1],...requestInput})).digest('hex')
    result=await write('asset.write','asset-version-create',tail[1]!,async(service,repositories,_audit,client)=>{
      const prior=await repositories.journal.findReceipt(projectId,'ServerModeApi','asset.append-version',key!)
      if(prior){if(prior.payload_hash!==inputHash)throw new BusinessApiError(409,'IDEMPOTENCY_CONFLICT','Idempotency key was reused with different input.');return prior.result_snapshot}
      if(!Number.isInteger(requestInput.expectedRevision)||typeof requestInput.materialId!=='string'||!requestInput.materialId||typeof requestInput.changeNote!=='string'||!requestInput.changeNote.trim()||requestInput.changeNote.length>500||!['manual','task'].includes(String(source.kind)))throw new BusinessApiError(422,'VALIDATION','AssetVersion input is invalid.')
      const materialIds=requestInput.materialIds
      if(replaceMaterials&&(!Array.isArray(materialIds)||materialIds.length<1||materialIds.length>100||materialIds[0]!==requestInput.materialId||materialIds.some(id=>typeof id!=='string'||!id)||new Set(materialIds).size!==materialIds.length))throw new BusinessApiError(422,'VALIDATION','Invalid version material list.')
      const material=(await requireStorage().get(client,projectId,requestInput.materialId)).material
      let safeSource:Record<string,unknown>={kind:'manual'}
      if(source.kind==='task'){
        if(typeof source.taskId!=='string'||typeof source.taskRunId!=='string'||!await authorizeResource(client,'tasks',source.taskId))throw new BusinessApiError(404,'NOT_FOUND','Task source not found in this project.')
        const run=await client.query('SELECT 1 FROM task_runs WHERE project_id=$1 AND task_id=$2 AND id=$3',[projectId,source.taskId,source.taskRunId]);if(!run.rowCount)throw new BusinessApiError(404,'NOT_FOUND','TaskRun source not found in this project.')
        safeSource={kind:'task',taskId:source.taskId,taskRunId:source.taskRunId}
      }
      const created=await service.appendAssetVersion(projectId,tail[1]!,Number(requestInput.expectedRevision),{material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},actual:material.actual,source:safeSource as import('../../../src/infrastructure/repository/domain.ts').AssetVersion['source'],changeNote:requestInput.changeNote})
      const reference=await requireStorage().linkVersion(client,projectId,tail[1]!,created.version.id,material.materialId),output={...created,material,reference}
      for(const materialId of (materialIds as string[]|undefined)?.slice(1)??[]){
        await requireStorage().linkVersion(client,projectId,tail[1]!,created.version.id,materialId)
      }
      await repositories.journal.recordReceipt(projectId,{id:randomUUID(),service:'ServerModeApi',operationName:'asset.append-version',actorId:actor.userId,idempotencyKey:key!,payloadHash:inputHash,resultSnapshot:output,committedAt:new Date().toISOString()})
      return output
    });status=201
  }
  else if(tail[0]==='assets'&&tail.length===3&&tail[2]==='versions'&&method==='GET'){recordRoute('/api/v1/projects/:projectId/assets/:assetId/versions');await read('asset.read','assets',tail[1]);result={versions:(await svc.asset(projectId,tail[1]!)).versions}}
  else if(tail[0]==='assets'&&tail.length===5&&tail[2]==='versions'&&tail[4]==='select'&&method==='POST'){recordRoute('/api/v1/projects/:projectId/assets/:assetId/versions/:versionId/select');
    const requestInput={expectedRevision:Number(body.expectedRevision),canvasId:String(body.canvasId??''),groupId:String(body.groupId??''),direction:String(body.direction??'')}
    result=await write('asset.write','asset-version-select',tail[1]!,async(service,_repositories,_audit,client)=>{
      if(!await authorizeCanvasWrite(client))throw new BusinessApiError(404,'NOT_FOUND','Canvas not found.')
      if(!requestInput.canvasId||!requestInput.groupId||!['front','front_right','right','back_right','back','back_left','left','front_left'].includes(requestInput.direction))throw new BusinessApiError(422,'VALIDATION','Direction selection input is invalid.')
      const canvas=await service.canvas(projectId,requestInput.canvasId),group=canvas.objects.find(item=>item.id===requestInput.groupId)
      const groupContent=group?.content&&typeof group.content==='object'&&!Array.isArray(group.content)?group.content as Record<string,unknown>:{}
      const preview=groupContent.characterPreview&&typeof groupContent.characterPreview==='object'&&!Array.isArray(groupContent.characterPreview)?groupContent.characterPreview as Record<string,unknown>:{}
      const candidateLists=preview.candidates&&typeof preview.candidates==='object'&&!Array.isArray(preview.candidates)?preview.candidates as Record<string,unknown[]>:{}
      const list=Array.isArray(candidateLists[requestInput.direction])?candidateLists[requestInput.direction] as Array<Record<string,unknown>>:[]
      const candidate=list.find(item=>item.version_id===tail[3]&&item.direction===requestInput.direction)
      if(!group||preview.output_asset_id!==tail[1]||!candidate||typeof candidate.direction_material_id!=='string')throw new BusinessApiError(404,'NOT_FOUND','Candidate version is unavailable for this Canvas direction.')
      const {material}=await requireStorage().get(client,projectId,candidate.direction_material_id)
      const child=canvas.objects.find(item=>{
        const content=item.content&&typeof item.content==='object'&&!Array.isArray(item.content)?item.content as Record<string,unknown>:{}
        return content.parentId===requestInput.groupId&&content.characterDirection===requestInput.direction
      })
      if(!child)throw new BusinessApiError(404,'NOT_FOUND','Canvas direction layer was not found.')
      await service.selectAssetVersion(projectId,tail[1]!,requestInput.expectedRevision,tail[3]!)
      const childContent=child.content&&typeof child.content==='object'&&!Array.isArray(child.content)?child.content as Record<string,unknown>:{}
      const adoptedList=list.map(item=>({...item,adopted:item.version_id===tail[3]}))
      candidateLists[requestInput.direction]=adoptedList
      const baseline=preview.baseline_report&&typeof preview.baseline_report==='object'&&!Array.isArray(preview.baseline_report)?preview.baseline_report as Record<string,unknown>:{}
      const selectedReport=candidate.baseline===true?baseline:candidate
      const updatedPreview={...preview,candidates:candidateLists,output_version_id:tail[3],
        consistency_report:selectedReport.consistency_report??preview.consistency_report,
        checks:selectedReport.checks??preview.checks,issues:selectedReport.issues??preview.issues}
      const updatedChild={...child,references:[{assetId:tail[1],versionId:tail[3]}],content:{...childContent,material:{id:material.materialId,uri:material.uri,mediaType:material.mediaType,mock:false},characterReviewStatus:candidate.status,
        characterKeypoints:candidate.keypoints??childContent.characterKeypoints,characterNormalizedBounds:candidate.normalized_bounds??childContent.characterNormalizedBounds,characterModelChecks:candidate.model_checks??childContent.characterModelChecks}}
      const updatedGroup={...group,content:{...groupContent,characterPreview:updatedPreview}}
      const saved=await service.applyCanvas(projectId,requestInput.canvasId,canvas.document.revision,{upsert:[updatedChild,updatedGroup],deleteIds:[]})
      return{assetId:tail[1],versionId:tail[3],direction:requestInput.direction,canvasRevision:saved.document.revision}
    })
  }
  else if(tail[0]==='assets'&&tail.length===3&&tail[2]==='history'&&method==='GET'){recordRoute('/api/v1/projects/:projectId/assets/:assetId/history');await read('asset.read','assets',tail[1]);result={asset:(await svc.asset(projectId,tail[1]!)).asset,versions:(await svc.asset(projectId,tail[1]!)).versions}}
  else if(tail[0]==='assets'&&tail.length===4&&tail[2]==='versions'&&method==='GET'){recordRoute('/api/v1/projects/:projectId/assets/:assetId/versions/:versionId');await read('asset.read','assets',tail[1]);if(!await authorizeResource(readClient!,'asset_versions',tail[3]!,tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','AssetVersion not found in this project.');result={version:await svc.assetVersion(projectId,tail[1]!,tail[3]!)} }
  else if(tail[0]==='assets'&&tail.length===2&&method==='PATCH'){recordRoute('/api/v1/projects/:projectId/assets/:assetId');result=await write('asset.write','asset',tail[1]!,service=>service.updateAssetMetadata(projectId,tail[1]!,Number(body.expectedRevision),body))}
  else if(tail[0]==='assets'&&tail.length===2&&method==='DELETE'){recordRoute('/api/v1/projects/:projectId/assets/:assetId');result=await write('asset.delete','asset',tail[1]!,service=>service.setAssetDeleted(projectId,tail[1]!,Number(body.expectedRevision),true))}
  else if(tail[0]==='assets'&&tail.length===3&&tail[2]==='restore'&&method==='POST'){recordRoute('/api/v1/projects/:projectId/assets/:assetId/restore');result=await write('asset.write','asset',tail[1]!,service=>service.setAssetDeleted(projectId,tail[1]!,Number(body.expectedRevision),false))}
  else if(tail[0]==='assets'&&tail.length===5&&tail[2]==='versions'&&tail[4]==='materials'&&method==='GET'){recordRoute('/api/v1/projects/:projectId/assets/:assetId/versions/:versionId/materials');
    await read('asset.read','assets',tail[1]);if(!await authorizeResource(readClient!,'asset_versions',tail[3]!,tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','AssetVersion not found in this project.')
    result={materials:await StorageService.versionMaterials(readClient!,projectId,tail[3]!)}
  }
  else if(tail[0]==='assets'&&tail.length===5&&tail[2]==='versions'&&tail[4]==='materials'&&method==='POST'){recordRoute('/api/v1/projects/:projectId/assets/:assetId/versions/:versionId/materials');
    result=await write('asset.write','asset-version-material',tail[3]!,async(_service,_repositories,_audit,client)=>{
      if(!await authorizeResource(client,'assets',tail[1]!)||!await authorizeResource(client,'asset_versions',tail[3]!,tail[1]!))throw new BusinessApiError(404,'NOT_FOUND','AssetVersion not found in this project.')
      return requireStorage().linkVersion(client,projectId,tail[1]!,tail[3]!,String(body.materialId??''))
    });status=201
  }
  else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===2&&method==='POST'){recordRoute('/api/v1/projects/:projectId/storage/uploads');
    const upload=await write('asset.write','storage-upload',null,async(_service,_repositories,_audit,client)=>requireStorage().createUpload(client,{fileName:body.fileName,mediaType:body.mediaType,sizeBytes:body.sizeBytes},projectId,actor.userId,key!))
    result={uploadId:upload.session.id,expiresAt:upload.session.expires_at,...(upload.material?{}:{uploadUrl:await requireStorage().createUploadUrl(upload.session)}),headers:{'Content-Type':upload.session.declared_media_type,'If-None-Match':'*'},material:upload.material};status=upload.material?200:201
  }
  else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===2&&method==='GET'){recordRoute('/api/v1/projects/:projectId/storage/uploads');
    await read('asset.write');result={uploads:await requireStorage().listUploads(readClient!,projectId,actor.userId)}
  }
  else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===4&&tail[3]==='retry'&&method==='POST'){recordRoute('/api/v1/projects/:projectId/storage/uploads/:uploadId/retry');
    result=await write('asset.write','storage-upload-retry',tail[2]!,async(_service,_repositories,_audit,client)=>requireStorage().retryUploadUrl(client,projectId,tail[2]!,actor.userId))
  }
  else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===4&&tail[3]==='complete'&&method==='POST'){recordRoute('/api/v1/projects/:projectId/storage/uploads/:uploadId/complete');
    const begin=await write('asset.write','storage-upload-complete',tail[2]!,async(_service,_repositories,_audit,client)=>requireStorage().beginComplete(client,projectId,tail[2]!))
    if(begin.existing){result={material:begin.existing};status=200}
    else {
      try {
        const material=await write('asset.write','storage-upload-complete',tail[2]!,async(_service,_repositories,_audit,client)=>{
          const service=requireStorage()
          const check=await service.verifyAndPromote(begin.row)
          return service.finishComplete(client,projectId,tail[2]!,check)
        })
        try{await storageProvider!.delete(begin.row.staging_key);await write('asset.write','storage-upload-cleanup',tail[2]!,async(_service,_repositories,_audit,client)=>requireStorage().finishCleanup(client,projectId,tail[2]!,actor.userId))}catch{/* completed metadata remains authoritative; cleanup can be retried explicitly */}
        result={material};status=201
      } catch(error) {
        if(error instanceof StorageError&&[422,404].includes(error.status)) {
          try{await storageProvider!.delete(begin.row.staging_key);if(begin.row.final_key)await storageProvider!.delete(begin.row.final_key)}catch{/* cancelled sessions can be retried */}
          try{await write('asset.write','storage-upload-cancel',tail[2]!,async(_service,_repositories,_audit,client)=>requireStorage().cancelUpload(client,projectId,tail[2]!,actor.userId))}catch{/* preserve the verification error */}
        }
        throw error
      }
    }
  }
  else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===3&&method==='DELETE'){recordRoute('/api/v1/projects/:projectId/storage/uploads/:uploadId');
    const keys=await write('asset.write','storage-upload-cancel',tail[2]!,async(_service,_repositories,_audit,client)=>requireStorage().cancelUpload(client,projectId,tail[2]!,actor.userId))
    for(const storageKey of keys.split('\n'))if(storageKey)await storageProvider!.delete(storageKey)
    await write('asset.write','storage-upload-cleanup',tail[2]!,async(_service,_repositories,_audit,client)=>requireStorage().finishCleanup(client,projectId,tail[2]!,actor.userId))
    result={cancelled:true}
  }
  else if(tail[0]==='storage'&&tail[1]==='uploads'&&tail.length===4&&tail[3]==='cleanup'&&method==='POST'){recordRoute('/api/v1/projects/:projectId/storage/uploads/:uploadId/cleanup');
    const cleanup=await write('asset.write','storage-upload-cleanup',tail[2]!,async(_service,_repositories,_audit,client)=>requireStorage().beginCleanup(client,projectId,tail[2]!,actor.userId))
    for(const storageKey of cleanup.keys)await storageProvider!.delete(storageKey)
    await write('asset.write','storage-upload-cleanup',tail[2]!,async(_service,_repositories,_audit,client)=>requireStorage().finishCleanup(client,projectId,tail[2]!,actor.userId))
    result={cleaned:true}
  }
  else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===2&&method==='GET'){recordRoute('/api/v1/projects/:projectId/storage/materials');
    await read('asset.read')
    const params=new URL(request.url||path,'http://localhost').searchParams
    const page=await requireStorage().listMaterialsPage(readClient!,projectId,pageCursor(params),pageLimit(params))
    result=params.has('limit')||params.has('cursor')?page:{...page,materials:page.items}
  }
  else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===3&&method==='GET'){recordRoute('/api/v1/projects/:projectId/storage/materials/:materialId');
    await read('asset.read');result={material:(await requireStorage().get(readClient!,projectId,tail[2]!)).material}
  }
  else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===4&&['download','preview'].includes(tail[3]!)&&method==='GET'){recordRoute(tail[3]==='download'?'/api/v1/projects/:projectId/storage/materials/:materialId/download':'/api/v1/projects/:projectId/storage/materials/:materialId/preview');
    await read('asset.read')
    const params=new URL(request.url||path,'http://localhost').searchParams,requested=params.get('variant')
    if(tail[3]==='preview'&&requested!==null){
      if(!['thumbnail','preview','original'].includes(requested))throw new BusinessApiError(422,'VALIDATION','图片资源规格无效。')
      result=await requireStorage().imageResource(readClient!,projectId,tail[2]!,requested as 'thumbnail'|'preview'|'original')
    }else{
      const link=await requireStorage().signedUrl(readClient!,projectId,tail[2]!,tail[3]==='preview')
      result={...link,expiresAt:new Date(Date.now()+link.expiresIn*1000).toISOString()}
    }
  }
  else if(tail[0]==='storage'&&tail[1]==='materials'&&tail.length===3&&method==='DELETE'){recordRoute('/api/v1/projects/:projectId/storage/materials/:materialId');
    const job=await write('asset.delete','storage-material-delete',tail[2]!,async(_service,_repositories,_audit,client)=>requireStorage().beginDelete(client,projectId,tail[2]!))
    try{await storageProvider!.delete(job.storageKey);for(const key of job.derivativeStorageKeys)await storageProvider!.delete(key);await write('asset.delete','storage-material-delete',tail[2]!,async(_service,_repositories,_audit,client)=>requireStorage().finishDelete(client,projectId,tail[2]!,job.jobId));result={deleted:true}}
    catch{try{await write('asset.delete','storage-material-delete',tail[2]!,async(_service,_repositories,_audit,client)=>requireStorage().failDelete(client,projectId,tail[2]!,job.jobId))}catch{/* pending job remains recoverable */}throw new BusinessApiError(503,'DELETE_PENDING','Object deletion is pending and can be retried.',true)}
  }
  else {recordRoute('unmatched');return {matched:false}}
  return {matched:true,status,data:result}
}
