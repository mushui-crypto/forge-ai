import {contractError,fail,type AsyncResult} from '../../infrastructure/result/result.ts'
import type {Asset,AssetOperationReceipt,AssetSpecification,AssetVersion,ArtifactSource,ReviewOperation} from '../../infrastructure/repository/domain.ts'
import type {Page,ProjectCommandOperation} from '../../infrastructure/repository/contract.ts'
import type {ActualMetadata,MaterialRef,MaterialSaved} from '../../infrastructure/material/material-storage.ts'
import type {ServiceDependencies,ServiceRuntime} from '../shared.ts'
import {allocateId,completeRoot,ensureRootCommitted,findExistingRoot,hashPayload,injectFault,nowIso,operationPayload,prepareRoot,projectScope,receiptFor,runProject,serviceError,unwrap} from '../shared.ts'

export type SpecInput=Pick<AssetSpecification,'usage'|'visualStyle'|'target'|'constraints'|'referenceAssetIds'>
export type AssetCreated={asset:Asset;specification:AssetSpecification;version:AssetVersion}
export type Comparison={left:AssetVersion;right:AssetVersion}
type SourceInput=ArtifactSource
const valid=(value:unknown):value is string=>typeof value==='string'&&value.trim().length>0
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
const currentTime=(runtime:ServiceRuntime)=>nowIso(runtime.deps)
function operationResult<T>(op:ProjectCommandOperation):T|null {
 if(op.state==='completed')return op.resultSnapshot as unknown as T
 if(op.state==='aborted')throw serviceError('INVALID_TRANSITION','资产操作已终止。',false,{recoveryId:op.id})
 return null
}
function specValid(spec:SpecInput):void {
 if(!spec||typeof spec.usage!=='string'||typeof spec.visualStyle!=='string'||!spec.target||![spec.target.width,spec.target.height].every(v=>v===null||Number.isFinite(v)&&v>0)||![spec.target.format,spec.target.engine].every(v=>v===null||typeof v==='string')||!Array.isArray(spec.constraints)||spec.constraints.some(v=>typeof v!=='string')||!Array.isArray(spec.referenceAssetIds)||spec.referenceAssetIds.some(v=>!valid(v)))throw serviceError('VALIDATION_ERROR','资产规范无效。')
}
function validateSource(source:SourceInput):void {
 if(!source||!['manual','canvas','task','workflow','legacy'].includes(source.kind))throw serviceError('VALIDATION_ERROR','资产来源无效。')
 if(Boolean(source.canvasDocumentId)!==Boolean(source.canvasObjectId))throw serviceError('VALIDATION_ERROR','画布来源必须同时包含文档和对象。')
}
function makeAssetReceipt(op:ProjectCommandOperation,assetId:string,outputVersionId:string|null,snapshot:unknown,at:string):AssetOperationReceipt {
 return {operationId:op.id,projectId:op.targetProjectId,operationName:op.operationName as AssetOperationReceipt['operationName'],idempotencyKey:op.idempotencyKey,payloadHash:op.payloadHash,assetId,outputVersionId,resultSnapshot:snapshot as import('../../infrastructure/repository/contract.ts').Json,committedAt:at}
}
async function replayAssetReceipt<T>(runtime:ServiceRuntime,op:ProjectCommandOperation,operationName:AssetOperationReceipt['operationName']):Promise<T|null>{
 const receipt=unwrap(await runtime.repos.asset!.findReceipt({projectId:op.targetProjectId,operationName,idempotencyKey:op.idempotencyKey}))
 if(!receipt)return null
 if(receipt.operationId!==op.id||receipt.payloadHash!==op.payloadHash)throw serviceError('IDEMPOTENCY_CONFLICT','资产权威收据与待恢复操作不匹配。',false,{recoveryId:op.id})
 return completeRoot(runtime,op,receipt.resultSnapshot as T)
}
async function commitNewVersion(runtime:ServiceRuntime,op:ProjectCommandOperation,args:{asset:Asset;specification:AssetSpecification;version:AssetVersion;expectedRevision:number|null}):Promise<void>{
 const {asset,specification,version,expectedRevision}=args
 const at=currentTime(runtime),snapshot={asset,specification,version}
 const pin=unwrap(await runtime.materials.pin({projectId:asset.projectId,ref:version.material,operationId:op.id,actorId:op.actorId,idempotencyKey:`${op.id}:pin:${version.material.id}`}))
 if(pin.metadata.state!=='pinned'||pin.receipt.operationId!==op.id)throw serviceError('RECOVERY_REQUIRED','素材固定收据未能确认。',false,{recoveryId:op.id})
 await injectFault(runtime,'asset.after-pin',op.id)
 const receipt=makeAssetReceipt(op,asset.id,version.id,snapshot,at)
 const saved=await runtime.repos.asset!.commit({projectId:asset.projectId,aggregateId:asset.id,expectedRevision,receipt:receiptFor(op,snapshot,at) as Extract<import('../../infrastructure/repository/contract.ts').CommandReceipt,{commandScope:{kind:'project'}}>,assetReceipt:receipt,records:[asset,specification,version]})
 if(!saved.ok)throw serviceError(saved.error.code,saved.error.message,saved.error.retryable,{recoveryId:op.id})
 await injectFault(runtime,'asset.after-version-commit',op.id)
}

export function createAssetService(deps:ServiceDependencies){
 const saveMaterial=(c:{projectId:string;actorId:string;idempotencyKey:string;bytes:Blob;fileName:string|null;mediaType:string|null;mock:boolean}):AsyncResult<MaterialSaved>=>runProject(deps,c.projectId,async runtime=>unwrap(await runtime.materials.save(c)))
 const get=(q:{projectId:string;assetId:string})=>runProject(deps,q.projectId,async runtime=>unwrap(await runtime.repos.asset!.get(q)))
 const permanentDelete=(c:{projectId:string;actorId:string;idempotencyKey:string;expectedRevision:number;assetId:string}):AsyncResult<{assetId:string;versionIds:string[];materials:{id:string;deleted:boolean;referenced:boolean}[]}>=>runProject(deps,c.projectId,async runtime=>{
  const semantic={assetId:c.assetId,expectedRevision:c.expectedRevision},args={scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'AssetService',operationName:'permanent_delete',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput:semantic},prior=await findExistingRoot(runtime,args)
  if(prior){const done=operationResult<{assetId:string;versionIds:string[];materials:{id:string;deleted:boolean;referenced:boolean}[]}>(prior.operation);if(done)return done}
  let op=prior?.operation
  if(!op){const current=unwrap(await runtime.repos.asset!.get({projectId:c.projectId,assetId:c.assetId}));if(!current.asset.deletedAt)throw serviceError('INVALID_TRANSITION','只有垃圾箱中的资产可以永久删除。');if(current.asset.revision!==c.expectedRevision)throw serviceError('REVISION_CONFLICT','资产已变化。');const unique=[...new Map(current.versions.map(v=>[v.material.id,v.material])).values()];op=(await prepareRoot(runtime,{...args,storedInput:{kind:'asset.permanent_delete',...semantic,materials:unique},targets:[{repository:'asset',aggregateId:c.assetId},...unique.map(ref=>({repository:'material' as const,aggregateId:ref.id}))]})).operation;await injectFault(runtime,'asset.permanent-delete.after-journal-prepare',op.id)}
  const saved=operationPayload<{assetId:string;expectedRevision:number;materials:MaterialRef[]}>(op)
  if(!Array.isArray(saved.materials))throw serviceError('CORRUPT_DATA','删除日志缺少素材清单。',false,{recoveryId:op.id})
  const receipt=receiptFor(op,{assetId:c.assetId},op.createdAt) as Extract<import('../../infrastructure/repository/contract.ts').CommandReceipt,{commandScope:{kind:'project'}}>
  const deleted=unwrap(await runtime.repos.asset!.permanentDelete({projectId:c.projectId,assetId:c.assetId,expectedRevision:c.expectedRevision,receipt}));try{await injectFault(runtime,'asset.permanent-delete.after-domain',op.id)}catch(cause){throw serviceError('RECOVERY_REQUIRED','资产已删除，剩余步骤需要恢复。',true,{recoveryId:op.id,cause})}await ensureRootCommitted(runtime,op);await injectFault(runtime,'asset.permanent-delete.after-root-commit',op.id)
  const materials:{id:string;deleted:boolean;referenced:boolean}[]=[]
  for(const ref of saved.materials){await injectFault(runtime,'asset.permanent-delete.before-material',op.id);const cleaned=await runtime.materials.cleanupPinned({projectId:c.projectId,actorId:c.actorId,idempotencyKey:`${op.id}:cleanup:${ref.id}`,operationId:op.id,assetId:c.assetId,ref});if(!cleaned.ok)throw serviceError(cleaned.error.code,cleaned.error.message,cleaned.error.retryable,{recoveryId:op.id});materials.push({id:ref.id,...cleaned.value});try{await injectFault(runtime,'asset.permanent-delete.after-material',op.id)}catch(cause){throw serviceError('RECOVERY_REQUIRED','素材清理已提交，操作需要恢复。',true,{recoveryId:op.id,cause})}}
  await injectFault(runtime,'asset.permanent-delete.before-journal-complete',op.id);return completeRoot(runtime,op,{...deleted,materials})
 })
 const changeMetadata=(c:{projectId:string;actorId:string;idempotencyKey:string;expectedRevision:number;assetId:string;action:'update_metadata'|'trash'|'restore_asset';name?:string;description?:string;tags?:string[]}):AsyncResult<Asset>=>runProject(deps,c.projectId,async runtime=>{
  const semantic={assetId:c.assetId,expectedRevision:c.expectedRevision,action:c.action,name:c.name??null,description:c.description??null,tags:c.tags??null},args={scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'AssetService',operationName:c.action,actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput:semantic},prior=await findExistingRoot(runtime,args)
  if(prior){const done=operationResult<Asset>(prior.operation);if(done)return done;const saved=await replayAssetReceipt<Asset>(runtime,prior.operation,c.action);if(saved)return saved}
  const current=unwrap(await runtime.repos.asset!.get({projectId:c.projectId,assetId:c.assetId}));if(current.asset.revision!==c.expectedRevision)throw serviceError('REVISION_CONFLICT','资产已变化。')
  if(c.action==='update_metadata'&&(!valid(c.name)||typeof c.description!=='string'||!Array.isArray(c.tags)||c.tags.some(t=>!valid(t))))throw serviceError('VALIDATION_ERROR','资产元数据无效。')
  if(c.action==='update_metadata'&&current.asset.deletedAt)throw serviceError('INVALID_TRANSITION','请先从垃圾箱恢复资产。')
  if(c.action==='trash'&&current.asset.deletedAt||c.action==='restore_asset'&&!current.asset.deletedAt)throw serviceError('INVALID_TRANSITION','资产当前状态不能执行此操作。')
  const op=prior?.operation??(await prepareRoot(runtime,{...args,storedInput:{kind:`asset.${c.action}`,...semantic,createdAt:currentTime(runtime)},targets:[{repository:'asset',aggregateId:c.assetId}]})).operation,at=operationPayload<{createdAt:string}>(op).createdAt
  const asset:Asset={...current.asset,...(c.action==='update_metadata'?{name:c.name!.trim(),description:c.description!,tags:c.tags!.map(t=>t.trim())}:{}),...(c.action==='trash'?{deletedAt:at}:c.action==='restore_asset'?{deletedAt:null}:{}),revision:current.asset.revision+1,updatedAt:at},receipt=makeAssetReceipt(op,asset.id,null,asset,at)
  const saved=await runtime.repos.asset!.commit({projectId:c.projectId,aggregateId:asset.id,expectedRevision:unwrap(await runtime.repos.asset!.getRevision({projectId:c.projectId,aggregateId:asset.id})),receipt:receiptFor(op,asset,at) as Extract<import('../../infrastructure/repository/contract.ts').CommandReceipt,{commandScope:{kind:'project'}}>,assetReceipt:receipt,records:[asset]});if(!saved.ok)throw serviceError(saved.error.code,saved.error.message,saved.error.retryable,{recoveryId:op.id})
  await finishJournal(runtime,op,asset);return asset
 })
 const create=(c:{projectId:string;actorId:string;idempotencyKey:string;name:string;type:string;tags?:string[];spec:SpecInput;material:MaterialRef;actual:ActualMetadata;source:SourceInput;independent:boolean;existingAssetId:string|null}):AsyncResult<AssetCreated>=>{
  if(!valid(c.projectId)||!valid(c.actorId)||!valid(c.idempotencyKey)||!valid(c.name)||!valid(c.type)||!c.material||!c.actual||typeof c.independent!=='boolean'||!(c.existingAssetId===null||valid(c.existingAssetId)))return Promise.resolve(fail(contractError('VALIDATION_ERROR','资产创建参数无效。',false)))
  try{specValid(c.spec);validateSource(c.source)}catch(e){return Promise.resolve(fail(e instanceof Error?contractError('VALIDATION_ERROR',e.message,false):contractError('VALIDATION_ERROR','资产输入无效。',false)))}
  return runProject(deps,c.projectId,async runtime=>{
   const semantic={name:c.name.trim(),type:c.type,...(c.tags?.length?{tags:c.tags}:{}),spec:c.spec,material:c.material,actual:c.actual,source:c.source,independent:c.independent,existingAssetId:c.existingAssetId}
   const rootArgs={scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'AssetService',operationName:'create',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput:semantic}
   const prior=await findExistingRoot(runtime,rootArgs)
   if(prior){const done=operationResult<AssetCreated>(prior.operation);if(done)return done;return recoverCreate(runtime,prior.operation)}
   if(c.source.kind==='canvas'&&!c.independent&&c.existingAssetId)throw serviceError('VALIDATION_ERROR','Canvas 来源复用模式不能同时指定独立创建。')
   if(c.existingAssetId&&c.independent)throw serviceError('VALIDATION_ERROR','独立创建不能同时指定已有资产。')
   const canvasAssets=c.source.canvasDocumentId&&c.source.canvasObjectId?unwrap(await runtime.repos.asset!.findByCanvas({projectId:c.projectId,documentId:c.source.canvasDocumentId,objectId:c.source.canvasObjectId})):[]
   let reuse:{asset:Asset;specification:AssetSpecification;versions:AssetVersion[]}|null=null
   if(c.existingAssetId){const selected=unwrap(await runtime.repos.asset!.get({projectId:c.projectId,assetId:c.existingAssetId}));if(!selected.asset.source.canvasDocumentId||selected.asset.source.canvasDocumentId!==c.source.canvasDocumentId||selected.asset.source.canvasObjectId!==c.source.canvasObjectId)throw serviceError('PROJECT_MISMATCH','所选资产不是该画布对象的关联资产。');reuse=selected}
   else if(c.source.kind==='canvas'&&!c.independent){if(canvasAssets.length>1)throw serviceError('VALIDATION_ERROR','该画布对象关联多个独立资产，请明确选择。');if(canvasAssets.length===1)reuse=unwrap(await runtime.repos.asset!.get({projectId:c.projectId,assetId:canvasAssets[0].id}))}
   const payloadHash=await hashPayload({scope:rootArgs.scope,service:rootArgs.service,operationName:rootArgs.operationName,actorId:c.actorId,input:semantic})
   const assetId=reuse?.asset.id??await allocateId(runtime,projectScope(c.projectId),'asset',c.actorId,`AssetService:create:${c.idempotencyKey}:asset`,payloadHash)
   const specId=reuse?.specification.id??await allocateId(runtime,projectScope(c.projectId),'asset_specification',c.actorId,`AssetService:create:${c.idempotencyKey}:specification`,payloadHash)
   const versionId=reuse?.versions.find(v=>v.id===reuse!.asset.currentVersionId)?.id??await allocateId(runtime,projectScope(c.projectId),'asset_version',c.actorId,`AssetService:create:${c.idempotencyKey}:version`,payloadHash)
   const at=currentTime(runtime),specification:AssetSpecification=reuse?.specification??{id:specId,projectId:c.projectId,assetId,revision:1,...c.spec,createdAt:at,updatedAt:at}
   const version:AssetVersion=reuse?.versions.find(v=>v.id===reuse!.asset.currentVersionId)??{id:versionId,projectId:c.projectId,assetId,versionNumber:1,parentVersionId:null,restoredFromVersionId:null,specificationSnapshot:specification,material:c.material,actualMetadata:c.actual,source:c.source,changeNote:'初始版本',createdAt:at}
   const asset:Asset=reuse?.asset??{id:assetId,projectId:c.projectId,name:c.name.trim(),type:c.type,...(semantic.tags?{tags:semantic.tags}:{}),specificationId:specId,currentVersionId:versionId,source:c.source,revision:1,createdAt:at,updatedAt:at}
   const output={asset,specification,version}
   const prepared=await prepareRoot(runtime,{...rootArgs,storedInput:{kind:'asset.create',...semantic,assetId,specificationId:specId,versionId,createdAt:at},targets:[{repository:'asset',aggregateId:assetId},{repository:'material',aggregateId:c.material.id}]})
   return commitCreate(runtime,prepared.operation,output,reuse!==null)
  })
 }
 async function recoverCreate(runtime:ServiceRuntime,op:ProjectCommandOperation):Promise<AssetCreated>{
  const saved=operationPayload<{assetId:string;specificationId:string;versionId:string;createdAt:string;material:MaterialRef;actual:ActualMetadata;source:SourceInput;spec:SpecInput;name:string;type:string;tags?:string[]}>(op)
  const existing=await runtime.repos.asset!.get({projectId:op.targetProjectId,assetId:saved.assetId})
  if(existing.ok){const receipt=unwrap(await runtime.repos.asset!.findReceipt({projectId:op.targetProjectId,operationName:'create',idempotencyKey:op.idempotencyKey}));if(receipt?.operationId===op.id)return receipt.resultSnapshot as unknown as AssetCreated}
  const asset:Asset={id:saved.assetId,projectId:op.targetProjectId,name:saved.name,type:saved.type,...(saved.tags?{tags:saved.tags}:{}),specificationId:saved.specificationId,currentVersionId:saved.versionId,source:saved.source,revision:1,createdAt:saved.createdAt,updatedAt:saved.createdAt}
  const specification:AssetSpecification={id:saved.specificationId,projectId:op.targetProjectId,assetId:asset.id,revision:1,...saved.spec,createdAt:saved.createdAt,updatedAt:saved.createdAt}
  const version:AssetVersion={id:saved.versionId,projectId:op.targetProjectId,assetId:asset.id,versionNumber:1,parentVersionId:null,restoredFromVersionId:null,specificationSnapshot:specification,material:saved.material,actualMetadata:saved.actual,source:saved.source,changeNote:'初始版本',createdAt:saved.createdAt}
  return commitCreate(runtime,op,{asset,specification,version},false)
 }
 async function commitCreate(runtime:ServiceRuntime,op:ProjectCommandOperation,result:AssetCreated,reuse:boolean):Promise<AssetCreated>{
  const at=currentTime(runtime)
  if(reuse){unwrap(await runtime.materials.get({projectId:result.asset.projectId,ref:result.version.material}))}
  else await commitNewVersion(runtime,op,{...result,expectedRevision:null})
  if(reuse){const receipt=makeAssetReceipt(op,result.asset.id,result.version.id,result,at);const saved=await runtime.repos.asset!.commit({projectId:result.asset.projectId,aggregateId:result.asset.id,expectedRevision:unwrap(await runtime.repos.asset!.getRevision({projectId:result.asset.projectId,aggregateId:result.asset.id})),receipt:receiptFor(op,result,at) as Extract<import('../../infrastructure/repository/contract.ts').CommandReceipt,{commandScope:{kind:'project'}}>,assetReceipt:receipt,records:[result.asset,result.specification]});if(!saved.ok)throw serviceError(saved.error.code,saved.error.message,saved.error.retryable,{recoveryId:op.id})}
  const current=unwrap(await runtime.repos.journal.get({scope:op.commandScope,operationId:op.id}));if(current.state==='prepared'){const next={...current,state:'domain_committed' as const,domainReceiptOperationId:op.id};unwrap(await runtime.repos.journal.advance({scope:current.commandScope,operationId:op.id,expectedState:'prepared',next}))}
  await injectFault(runtime,'asset.before-journal-complete',op.id)
  return completeRoot(runtime,op,result)
 }
 const updateSpecification=(c:{projectId:string;actorId:string;idempotencyKey:string;expectedRevision:number;assetId:string;spec:SpecInput}):AsyncResult<AssetSpecification>=>{
  try{specValid(c.spec)}catch(e){return Promise.resolve(fail(contractError('VALIDATION_ERROR',e instanceof Error?e.message:'规范无效。',false)))}
  return runProject(deps,c.projectId,async runtime=>{
   const semantic={assetId:c.assetId,expectedRevision:c.expectedRevision,spec:c.spec},rootArgs={scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'AssetService',operationName:'update_specification',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput:semantic}
   const prior=await findExistingRoot(runtime,rootArgs);if(prior){const done=operationResult<AssetSpecification>(prior.operation);if(done)return done;const replayed=await replayAssetReceipt<AssetSpecification>(runtime,prior.operation,'update_specification');if(replayed)return replayed}
   const existing=unwrap(await runtime.repos.asset!.get({projectId:c.projectId,assetId:c.assetId}));if(existing.specification.revision!==c.expectedRevision)throw serviceError('REVISION_CONFLICT','资产规范已变化。')
   const op=prior?.operation??(await prepareRoot(runtime,{...rootArgs,storedInput:{kind:'asset.update_specification',...semantic,createdAt:currentTime(runtime)},targets:[{repository:'asset',aggregateId:c.assetId}]})).operation
   const at=operationPayload<{createdAt:string}>(op).createdAt
   const specification:AssetSpecification={...existing.specification,...c.spec,revision:existing.specification.revision+1,updatedAt:at}
   const asset:Asset={...existing.asset,revision:existing.asset.revision+1,updatedAt:at}
   const result=specification,receipt=makeAssetReceipt(op,asset.id,null,result,at)
   const saved=await runtime.repos.asset!.commit({projectId:c.projectId,aggregateId:asset.id,expectedRevision:unwrap(await runtime.repos.asset!.getRevision({projectId:c.projectId,aggregateId:asset.id})),receipt:receiptFor(op,result,at) as Extract<import('../../infrastructure/repository/contract.ts').CommandReceipt,{commandScope:{kind:'project'}}>,assetReceipt:receipt,records:[asset,specification]});if(!saved.ok)throw serviceError(saved.error.code,saved.error.message,saved.error.retryable,{recoveryId:op.id})
   const j=unwrap(await runtime.repos.journal.get({scope:op.commandScope,operationId:op.id}));if(j.state==='prepared')unwrap(await runtime.repos.journal.advance({scope:j.commandScope,operationId:j.id,expectedState:'prepared',next:{...j,state:'domain_committed',domainReceiptOperationId:j.id}}))
   return completeRoot(runtime,op,result)
  })
 }
 const appendVersion=(c:{projectId:string;actorId:string;idempotencyKey:string;expectedRevision:number;assetId:string;parentVersionId:string;material:MaterialRef;actual:ActualMetadata;source:SourceInput;changeNote:string}):AsyncResult<{asset:Asset;version:AssetVersion}>=>runProject(deps,c.projectId,async runtime=>{
  const semantic={assetId:c.assetId,expectedRevision:c.expectedRevision,parentVersionId:c.parentVersionId,material:c.material,actual:c.actual,source:c.source,changeNote:c.changeNote},rootArgs={scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'AssetService',operationName:'append_version',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput:semantic}
  const prior=await findExistingRoot(runtime,rootArgs);if(prior){const done=operationResult<{asset:Asset;version:AssetVersion}>(prior.operation);if(done)return done;const replayed=await replayAssetReceipt<{asset:Asset;version:AssetVersion}>(runtime,prior.operation,'append_version');if(replayed)return replayed}
  const current=unwrap(await runtime.repos.asset!.get({projectId:c.projectId,assetId:c.assetId}));if(current.asset.revision!==c.expectedRevision)throw serviceError('REVISION_CONFLICT','资产已变化。');if(current.asset.currentVersionId!==c.parentVersionId)throw serviceError('REVISION_CONFLICT','版本父级已变化。')
  const at=currentTime(runtime),payloadHash=await hashPayload({scope:rootArgs.scope,service:rootArgs.service,operationName:rootArgs.operationName,actorId:c.actorId,input:semantic}),versionId=await allocateId(runtime,projectScope(c.projectId),'asset_version',c.actorId,`AssetService:append_version:${c.idempotencyKey}:version`,payloadHash)
  const op=prior?.operation??(await prepareRoot(runtime,{...rootArgs,storedInput:{kind:'asset.append_version',...semantic,versionId,createdAt:at},targets:[{repository:'asset',aggregateId:c.assetId},{repository:'material',aggregateId:c.material.id}]})).operation
  const version:AssetVersion={id:versionId,projectId:c.projectId,assetId:c.assetId,versionNumber:current.versions.length+1,parentVersionId:current.asset.currentVersionId,restoredFromVersionId:null,specificationSnapshot:current.specification,material:c.material,actualMetadata:c.actual,source:c.source,changeNote:c.changeNote,createdAt:at}
  const asset={...current.asset,currentVersionId:version.id,revision:current.asset.revision+1,updatedAt:at}
  await commitNewVersion(runtime,op,{asset,specification:current.specification,version,expectedRevision:unwrap(await runtime.repos.asset!.getRevision({projectId:c.projectId,aggregateId:c.assetId}))})
  const result={asset,version};await finishJournal(runtime,op,result);return result
 })
 const restore=(c:{projectId:string;actorId:string;idempotencyKey:string;expectedRevision:number;assetId:string;versionId:string;source:ArtifactSource;changeNote:string}):AsyncResult<{asset:Asset;version:AssetVersion}>=>runProject(deps,c.projectId,async runtime=>{
  const semantic={assetId:c.assetId,versionId:c.versionId,expectedRevision:c.expectedRevision,source:c.source,changeNote:c.changeNote},rootArgs={scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'AssetService',operationName:'restore',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput:semantic}
  const prior=await findExistingRoot(runtime,rootArgs);if(prior){const done=operationResult<{asset:Asset;version:AssetVersion}>(prior.operation);if(done)return done;const replayed=await replayAssetReceipt<{asset:Asset;version:AssetVersion}>(runtime,prior.operation,'restore');if(replayed)return replayed}
  const current=unwrap(await runtime.repos.asset!.get({projectId:c.projectId,assetId:c.assetId}));if(current.asset.revision!==c.expectedRevision)throw serviceError('REVISION_CONFLICT','资产已变化。');const sourceVersion=current.versions.find(v=>v.id===c.versionId);if(!sourceVersion)throw serviceError('NOT_FOUND','要恢复的历史版本不存在。')
  const at=currentTime(runtime),payloadHash=await hashPayload({scope:rootArgs.scope,service:rootArgs.service,operationName:rootArgs.operationName,actorId:c.actorId,input:semantic}),versionId=await allocateId(runtime,projectScope(c.projectId),'asset_version',c.actorId,`AssetService:restore:${c.idempotencyKey}:version`,payloadHash)
  const op=prior?.operation??(await prepareRoot(runtime,{...rootArgs,storedInput:{kind:'asset.restore',...semantic,versionId,createdAt:at},targets:[{repository:'asset',aggregateId:c.assetId},{repository:'material',aggregateId:sourceVersion.material.id}]})).operation
  const version:AssetVersion={...sourceVersion,id:versionId,versionNumber:current.versions.length+1,parentVersionId:sourceVersion.id,restoredFromVersionId:sourceVersion.id,source:c.source,changeNote:c.changeNote,createdAt:at}
  const asset={...current.asset,currentVersionId:version.id,revision:current.asset.revision+1,updatedAt:at}
  await commitNewVersion(runtime,op,{asset,specification:current.specification,version,expectedRevision:unwrap(await runtime.repos.asset!.getRevision({projectId:c.projectId,aggregateId:c.assetId}))})
  const result={asset,version};await finishJournal(runtime,op,result);return result
 })
 const selectCurrent=(c:{projectId:string;actorId:string;idempotencyKey:string;expectedRevision:number;assetId:string;versionId:string}):AsyncResult<Asset>=>runProject(deps,c.projectId,async runtime=>{
  const semantic={assetId:c.assetId,versionId:c.versionId,expectedRevision:c.expectedRevision},args={scope:projectScope(c.projectId),targetProjectId:c.projectId,service:'AssetService',operationName:'select_current',actorId:c.actorId,idempotencyKey:c.idempotencyKey,semanticInput:semantic},prior=await findExistingRoot(runtime,args);if(prior){const done=operationResult<Asset>(prior.operation);if(done)return done;const replayed=await replayAssetReceipt<Asset>(runtime,prior.operation,'select_current');if(replayed)return replayed}
  const current=unwrap(await runtime.repos.asset!.get({projectId:c.projectId,assetId:c.assetId}));if(current.asset.revision!==c.expectedRevision)throw serviceError('REVISION_CONFLICT','资产已变化。');if(!current.versions.some(v=>v.id===c.versionId))throw serviceError('NOT_FOUND','版本不存在。')
  const op=prior?.operation??(await prepareRoot(runtime,{...args,storedInput:{kind:'asset.select_current',...semantic,createdAt:currentTime(runtime)},targets:[{repository:'asset',aggregateId:c.assetId}]})).operation,at=operationPayload<{createdAt:string}>(op).createdAt,asset={...current.asset,currentVersionId:c.versionId,revision:current.asset.revision+1,updatedAt:at},receipt=makeAssetReceipt(op,asset.id,null,asset,at)
  const saved=await runtime.repos.asset!.commit({projectId:c.projectId,aggregateId:c.assetId,expectedRevision:unwrap(await runtime.repos.asset!.getRevision({projectId:c.projectId,aggregateId:c.assetId})),receipt:receiptFor(op,asset,at) as Extract<import('../../infrastructure/repository/contract.ts').CommandReceipt,{commandScope:{kind:'project'}}>,assetReceipt:receipt,records:[asset]});if(!saved.ok)throw serviceError(saved.error.code,saved.error.message,saved.error.retryable,{recoveryId:op.id});await finishJournal(runtime,op,asset);return asset
 })
 const commitReviewOutput=(c:{projectId:string;actorId:string;idempotencyKey:string;operationId:string}):AsyncResult<{asset:Asset;version:AssetVersion}>=>runProject(deps,c.projectId,async runtime=>{
  const journal=unwrap(await runtime.repos.journal.get({scope:projectScope(c.projectId),operationId:c.operationId})),reviewOp=unwrap(await runtime.repos.review.getOperation({projectId:c.projectId,operationId:c.operationId})) as ReviewOperation
  if(journal.service!=='ReviewService'||journal.operationName!=='decide'||journal.targetProjectId!==c.projectId||!journal.targets.some(target=>target.repository==='asset'&&target.aggregateId===reviewOp.targetAssetId))throw serviceError('PROJECT_MISMATCH','审批操作未授权该资产输出。',false,{recoveryId:c.operationId})
  if(reviewOp.decision!=='approve'||!reviewOp.targetAssetId||!reviewOp.targetVersionId||!reviewOp.output||!reviewOp.specificationSnapshot||reviewOp.expectedAssetRevision===null)throw serviceError('VALIDATION_ERROR','审批操作不包含有效的资产输出。',false,{recoveryId:c.operationId})
  const prior=unwrap(await runtime.repos.asset!.findReceipt({projectId:c.projectId,operationName:'review_output',idempotencyKey:reviewOp.idempotencyKey}))
  if(prior){if(prior.operationId!==c.operationId||prior.payloadHash!==reviewOp.payloadHash)throw serviceError('IDEMPOTENCY_CONFLICT','审核资产收据与 ReviewOperation 不一致。');return prior.resultSnapshot as unknown as {asset:Asset;version:AssetVersion}}
  const current=unwrap(await runtime.repos.asset!.get({projectId:c.projectId,assetId:reviewOp.targetAssetId}));if(current.asset.revision!==reviewOp.expectedAssetRevision)throw serviceError('REVISION_CONFLICT','审核目标资产已变化，需人工恢复。',false,{recoveryId:c.operationId})
  const run=unwrap(await runtime.repos.task.getRun({projectId:c.projectId,runId:reviewOp.taskRunId})),snapshot=run.contextSnapshot.assets.find(item=>item.asset.id===reviewOp.targetAssetId&&item.version.id===reviewOp.targetVersionId)
  if(!snapshot||!same(snapshot.specification,reviewOp.specificationSnapshot))throw serviceError('PROJECT_MISMATCH','审核目标资产不在 TaskRun 执行快照中。',false,{recoveryId:c.operationId})
  const metadata=unwrap(await runtime.materials.getMetadata({projectId:c.projectId,ref:reviewOp.output.material}));if(!same(metadata.actual,reviewOp.output.actual))throw serviceError('VALIDATION_ERROR','审核输出实际元数据不匹配。',false,{recoveryId:c.operationId})
  const pin=unwrap(await runtime.materials.pin({projectId:c.projectId,ref:reviewOp.output.material,actorId:journal.actorId,idempotencyKey:`${c.operationId}:pin:${reviewOp.output.material.id}`,operationId:c.operationId}));if(pin.metadata.state!=='pinned')throw serviceError('RECOVERY_REQUIRED','审核素材固定尚未提交。',false,{recoveryId:c.operationId})
  await injectFault(runtime,'review.after-pin',c.operationId)
  const review=unwrap(await runtime.repos.review.get({projectId:c.projectId,id:reviewOp.reviewId})).review,versionId=await allocateId(runtime,projectScope(c.projectId),'asset_version',journal.actorId,`${c.operationId}:review-output-version`,reviewOp.payloadHash),at=currentTime(runtime),version:AssetVersion={id:versionId,projectId:c.projectId,assetId:current.asset.id,versionNumber:current.versions.length+1,parentVersionId:current.asset.currentVersionId,restoredFromVersionId:null,specificationSnapshot:reviewOp.specificationSnapshot,material:reviewOp.output.material,actualMetadata:reviewOp.output.actual,source:{kind:review.workflowExecutionId?'workflow':'task',taskId:run.taskId,taskRunId:reviewOp.taskRunId,...(review.workflowExecutionId?{workflowExecutionId:review.workflowExecutionId}:{})},changeNote:reviewOp.output.changeNote,createdAt:at},asset:Asset={...current.asset,currentVersionId:versionId,revision:current.asset.revision+1,updatedAt:at},result={asset,version},assetReceipt:AssetOperationReceipt={operationId:c.operationId,projectId:c.projectId,operationName:'review_output',idempotencyKey:reviewOp.idempotencyKey,payloadHash:reviewOp.payloadHash,assetId:asset.id,outputVersionId:versionId,resultSnapshot:result as unknown as import('../../infrastructure/repository/contract.ts').Json,committedAt:at}
  const saved=await runtime.repos.asset!.commit({projectId:c.projectId,aggregateId:asset.id,expectedRevision:unwrap(await runtime.repos.asset!.getRevision({projectId:c.projectId,aggregateId:asset.id})),receipt:receiptFor(journal,result,at) as Extract<import('../../infrastructure/repository/contract.ts').CommandReceipt,{commandScope:{kind:'project'}}>,assetReceipt,records:[asset,current.specification,version]});if(!saved.ok)throw serviceError(saved.error.code,saved.error.message,saved.error.retryable,{recoveryId:c.operationId});await injectFault(runtime,'review.after-asset-commit',c.operationId);return result
 })
 async function finishJournal<T>(runtime:ServiceRuntime,op:ProjectCommandOperation,result:T):Promise<T>{const j=unwrap(await runtime.repos.journal.get({scope:op.commandScope,operationId:op.id}));if(j.state==='prepared')unwrap(await runtime.repos.journal.advance({scope:j.commandScope,operationId:j.id,expectedState:'prepared',next:{...j,state:'domain_committed',domainReceiptOperationId:j.id}}));return completeRoot(runtime,op,result)}
 return {
  saveMaterial,getMaterial:(q:{projectId:string;ref:MaterialRef})=>runProject(deps,q.projectId,async runtime=>unwrap(await runtime.materials.get(q))),
  materialExists:(q:{projectId:string;ref:MaterialRef})=>runProject(deps,q.projectId,async runtime=>unwrap(await runtime.materials.exists(q))),
  getMaterialMetadata:(q:{projectId:string;ref:MaterialRef})=>runProject(deps,q.projectId,async runtime=>unwrap(await runtime.materials.getMetadata(q))),
  deleteTemporaryMaterial:(c:{projectId:string;actorId:string;idempotencyKey:string;ref:MaterialRef})=>runProject(deps,c.projectId,async runtime=>unwrap(await runtime.materials.deleteTemporary(c))),
  list:(q:{projectId:string;cursor?:string}):AsyncResult<Page<Asset>>=>runProject(deps,q.projectId,async runtime=>unwrap(await runtime.repos.asset!.list(q))),
  get,create,changeMetadata,permanentDelete,updateSpecification,appendVersion,selectCurrent,restore,commitReviewOutput,
  compare:(q:{projectId:string;assetId:string;left:string;right:string}):AsyncResult<Comparison>=>runProject(deps,q.projectId,async runtime=>{const result=unwrap(await runtime.repos.asset!.get({projectId:q.projectId,assetId:q.assetId})),left=result.versions.find(v=>v.id===q.left),right=result.versions.find(v=>v.id===q.right);if(!left||!right)throw serviceError('NOT_FOUND','比较版本不存在。');return{left,right}}),
 }
}
export type AssetService=ReturnType<typeof createAssetService>
