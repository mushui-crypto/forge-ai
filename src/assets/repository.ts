/** @deprecated Legacy mock repository; do not use for new Service Access writes. */
import {migrateLegacyAssets,type Asset,type AssetVersion} from './migration.ts'

export const assetStorageKey='forge-assets-v2'
export const backupStorageKey='forge-p045-legacy-snapshot-v1'
export const assetModeKey='forge-p045-asset-source-v1'
const legacyKey='forge-demo-data-v1'
type StorageLike=Pick<Storage,'length'|'key'|'getItem'|'setItem'>
export type Specification={id:string;assetId:string;projectId:string;usage:string;visualStyle:string;targetDimensions:string;targetFormat:string;targetEngine:string;constraints:string;referenceAssets:string[];updatedAt:string}
export type AppliedReview={reviewId:string;projectId:string;assetId:string;workflowRunId:string;nodeRunId:string;versionId:string}
export type AssetStore={schemaVersion:1;assets:Asset[];specifications:Specification[];appliedReviews:AppliedReview[]}
type Backup={schemaVersion:1;entries:Record<string,string>;createdAt:string}
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const str=(v:unknown):v is string=>typeof v==='string'&&v.length>0
const known=(v:Record<string,unknown>,allowed:string[])=>Object.keys(v).every(k=>allowed.includes(k))
const specFields=['id','assetId','projectId','usage','visualStyle','targetDimensions','targetFormat','targetEngine','constraints','referenceAssets','updatedAt']
const validSpec=(v:unknown,assetId:string,projectId:string):boolean=>obj(v)&&known(v,specFields)&&str(v.id)&&v.assetId===assetId&&v.projectId===projectId&&['usage','visualStyle','targetDimensions','targetFormat','targetEngine','constraints'].every(k=>typeof v[k]==='string')&&Array.isArray(v.referenceAssets)&&v.referenceAssets.every(str)&&str(v.updatedAt)
const validMetadata=(v:unknown):boolean=>v===null||(obj(v)&&known(v,['width','height','format','sizeBytes'])&&['width','height','sizeBytes'].every(k=>v[k]===undefined||(Number.isSafeInteger(v[k])&&(v[k] as number)>0))&&(v.format===undefined||str(v.format)))
export function validateAssetStore(value:unknown):value is AssetStore {
 try{
  if(!obj(value)||!known(value,['schemaVersion','assets','specifications','appliedReviews'])||value.schemaVersion!==1||!Array.isArray(value.assets)||!Array.isArray(value.specifications)||!Array.isArray(value.appliedReviews))return false
  const ids=new Set<string>(),versionIds=new Set<string>()
  for(const a of value.assets){if(!obj(a)||!known(a,['id','legacyId','projectId','name','type','currentVersionId','versions','origin'])||!str(a.id)||ids.has(a.id)||!str(a.projectId)||typeof a.name!=='string'||typeof a.type!=='string'||!Array.isArray(a.versions)||!a.versions.length||!str(a.currentVersionId)||!(a.legacyId===null||typeof a.legacyId==='string'||Number.isSafeInteger(a.legacyId))||!(a.origin===undefined||(obj(a.origin)&&known(a.origin,['canvasDocumentId','canvasObjectId','generationTaskId'])&&str(a.origin.canvasDocumentId)&&str(a.origin.canvasObjectId)&&(a.origin.generationTaskId===null||str(a.origin.generationTaskId)))))return false;ids.add(a.id);const numbers=new Set<number>()
   for(const v of a.versions){if(!obj(v)||!known(v,['id','assetId','versionNumber','parentVersionId','fileReference','specificationSnapshot','actualMetadata','changeNote','source','status','checked','createdAt'])||!str(v.id)||versionIds.has(v.id)||v.assetId!==a.id||!Number.isSafeInteger(v.versionNumber)||(v.versionNumber as number)<1||numbers.has(v.versionNumber as number)||!(v.parentVersionId===null||str(v.parentVersionId))||!(v.fileReference===null||typeof v.fileReference==='string')||!(v.specificationSnapshot===null||validSpec(v.specificationSnapshot,a.id,a.projectId))||!validMetadata(v.actualMetadata)||!(v.changeNote===null||typeof v.changeNote==='string')||typeof v.source!=='string'||!['制作中','待审核','需修改','已通过'].includes(v.status as string)||!(v.checked===null||typeof v.checked==='boolean')||!(v.createdAt===null||str(v.createdAt)))return false;versionIds.add(v.id);numbers.add(v.versionNumber as number)}
   const versions=a.versions as AssetVersion[];if(!versions.some(v=>v.id===a.currentVersionId)||versions.some(v=>v.parentVersionId!==null&&!versions.some(p=>p.id===v.parentVersionId&&p.versionNumber<v.versionNumber)))return false
  }
  const specs=new Set<string>();const assetsWithSpecs=new Set<string>();for(const s of value.specifications){if(!obj(s)||!str(s.id)||!str(s.assetId)||!str(s.projectId)||specs.has(s.id)||assetsWithSpecs.has(s.assetId)||!validSpec(s,s.assetId,s.projectId)||!value.assets.some((a:Asset)=>a.id===s.assetId&&a.projectId===s.projectId))return false;specs.add(s.id);assetsWithSpecs.add(s.assetId)}
  const reviews=new Set<string>();for(const r of value.appliedReviews){if(!obj(r)||!known(r,['reviewId','projectId','assetId','workflowRunId','nodeRunId','versionId'])||!str(r.reviewId)||reviews.has(r.reviewId)||!str(r.projectId)||!str(r.assetId)||!str(r.workflowRunId)||!str(r.nodeRunId)||!str(r.versionId)||!value.assets.some((a:Asset)=>a.id===r.assetId&&a.projectId===r.projectId&&a.versions.some(v=>v.id===r.versionId)))return false;reviews.add(r.reviewId)}
  return true
 }catch{return false}
}

/** Explicit migration only: snapshot all current keys first, then create a separate asset key. */
export function migrateStorage(storage:StorageLike):AssetStore {
 if(storage.getItem(assetStorageKey)!==null||storage.getItem(backupStorageKey)!==null)throw Error('迁移记录已存在，请先检查现有数据')
 const mode=storage.getItem(assetModeKey);if(mode!==null&&mode!=='legacy')throw Error('资产读取来源不受支持')
 const entries:Record<string,string>=Object.create(null);for(let i=0;i<storage.length;i++){const key=storage.key(i);if(key!==null){const raw=storage.getItem(key);if(raw!==null)entries[key]=raw}}
 const legacy=entries[legacyKey];if(legacy===undefined)throw Error('没有可迁移的旧项目数据')
 let parsed:unknown;try{parsed=JSON.parse(legacy)}catch{throw Error('旧项目数据损坏，未迁移')}
 const migrated=migrateLegacyAssets(parsed);const next:AssetStore={...migrated,specifications:[],appliedReviews:[]};if(!validateAssetStore(next))throw Error('迁移结果校验失败')
 const backup:Backup={schemaVersion:1,entries,createdAt:new Date().toISOString()};const rawBackup=JSON.stringify(backup)
 storage.setItem(backupStorageKey,rawBackup);if(storage.getItem(backupStorageKey)!==rawBackup)throw Error('旧数据快照无法验证')
 if(storage.length!==Object.keys(entries).length+1)throw Error('存储键已变更，迁移已停止')
 for(const [key,raw] of Object.entries(entries))if(storage.getItem(key)!==raw)throw Error('旧数据已变更，迁移已停止')
 const encoded=JSON.stringify(next);storage.setItem(assetStorageKey,encoded);if(storage.getItem(assetStorageKey)!==encoded)throw Error('新资产数据无法验证')
 return next
}
/** Resume only the exact validated snapshot after an interrupted first write. */
export function resumeMigration(storage:StorageLike):AssetStore {
 const mode=storage.getItem(assetModeKey);if(mode!==null&&mode!=='legacy')throw Error('资产读取来源不能恢复迁移')
 const entries=readRollbackSnapshot(storage)
 for(const [key,raw] of Object.entries(entries))if(storage.getItem(key)!==raw)throw Error('旧数据已变化，无法恢复迁移')
 const raw=entries[legacyKey];let parsed:unknown;try{parsed=JSON.parse(raw)}catch{throw Error('旧项目快照损坏')}
 const next:AssetStore={...migrateLegacyAssets(parsed),specifications:[],appliedReviews:[]};if(!validateAssetStore(next))throw Error('迁移结果校验失败')
 const encoded=JSON.stringify(next),existing=storage.getItem(assetStorageKey)
 const expectedCount=Object.keys(entries).length+1+(existing===null?0:1);if(storage.length!==expectedCount)throw Error('存储键已变更，无法恢复迁移')
 if(existing!==null&&existing!==encoded)throw Error('新资产数据存在冲突，未覆盖')
 if(existing===null)storage.setItem(assetStorageKey,encoded)
 if(storage.getItem(assetStorageKey)!==encoded)throw Error('新资产数据无法验证')
 return next
}
export function loadAssetStore(storage:Pick<Storage,'getItem'>):AssetStore|null {const raw=storage.getItem(assetStorageKey);if(raw===null)return null;let value:unknown;try{value=JSON.parse(raw)}catch{throw Error('资产数据损坏，原始值已保留')}if(!validateAssetStore(value))throw Error('资产数据版本或关联不受支持，原始值已保留');return value}
/** Read-only rollback source; never overwrites a key or discards post-migration changes. */
export function readRollbackSnapshot(storage:Pick<Storage,'getItem'>):Record<string,string> {const raw=storage.getItem(backupStorageKey);if(raw===null)throw Error('未找到迁移快照');let backup:unknown;try{backup=JSON.parse(raw)}catch{throw Error('迁移快照损坏')}if(!obj(backup)||backup.schemaVersion!==1||!obj(backup.entries)||!Object.values(backup.entries).every(v=>typeof v==='string')||typeof backup.entries[legacyKey]!=='string')throw Error('迁移快照格式不受支持');return {...backup.entries} as Record<string,string>}

/** The marker chooses the read source; unknown markers never silently fall back. */
export function readActiveAssetSource(storage:Pick<Storage,'getItem'>):{kind:'legacy';raw:string|null}|{kind:'v2';store:AssetStore} {
 const mode=storage.getItem(assetModeKey);if(mode===null||mode==='legacy')return {kind:'legacy',raw:storage.getItem(legacyKey)}
 if(mode!=='v2')throw Error('资产读取来源不受支持')
 readRollbackSnapshot(storage);const store=loadAssetStore(storage);if(!store)throw Error('新资产数据缺失');return {kind:'v2',store}
}
export function activateMigratedAssets(storage:Pick<Storage,'getItem'|'setItem'>):void {
 const mode=storage.getItem(assetModeKey);if(mode!==null&&mode!=='legacy')throw Error('资产读取来源不能切换')
 const backup=readRollbackSnapshot(storage);for(const [key,raw] of Object.entries(backup))if(storage.getItem(key)!==raw)throw Error('迁移后旧数据已变化，请检查冲突')
 if(!loadAssetStore(storage))throw Error('新资产数据缺失')
 storage.setItem(assetModeKey,'v2');if(storage.getItem(assetModeKey)!=='v2')throw Error('资产读取来源无法验证')
}
/** Preserve the new store on rollback; do not overwrite changed legacy records. */
export function rollbackAssetSource(storage:Pick<Storage,'getItem'|'setItem'>):void {
 if(storage.getItem(assetModeKey)!=='v2')throw Error('当前未使用新资产数据')
 const backup=readRollbackSnapshot(storage);if(storage.getItem(legacyKey)!==backup[legacyKey])throw Error('旧资产数据已变化，无法安全回退')
 storage.setItem(assetModeKey,'legacy');if(storage.getItem(assetModeKey)!=='legacy')throw Error('旧数据读取来源无法验证')
}

export function saveAssetStore(storage:Pick<Storage,'getItem'|'setItem'>,store:AssetStore,expectedRaw:string):void {
 if(!validateAssetStore(store))throw Error('拒绝保存无效资产关联')
 const existing=storage.getItem(assetStorageKey);if(existing!==expectedRaw)throw Error('资产数据已变更，请重新读取')
 const previous=loadAssetStore(storage);if(!previous)throw Error('资产数据不存在')
 for(const asset of previous.assets){const next=store.assets.find(a=>a.id===asset.id);if(!next||next.projectId!==asset.projectId||next.legacyId!==asset.legacyId||JSON.stringify(next.origin)!==JSON.stringify(asset.origin)||asset.versions.some(v=>JSON.stringify(v)!==JSON.stringify(next.versions.find(n=>n.id===v.id))))throw Error('历史版本与资产归属不可修改或删除')}
 if(previous.appliedReviews.some(review=>JSON.stringify(review)!==JSON.stringify(store.appliedReviews.find(r=>r.reviewId===review.reviewId))))throw Error('审核记录不可修改或删除')
 storage.setItem(assetStorageKey,JSON.stringify(store))
}
/** Updating a specification never mutates or creates a version. */
export function putSpecification(store:AssetStore,spec:Specification):AssetStore {
 const asset=store.assets.find(a=>a.id===spec.assetId&&a.projectId===spec.projectId);if(!asset)throw Error('资产或项目不存在')
 const other=store.specifications.find(s=>(s.id===spec.id&&s.assetId!==spec.assetId)||(s.assetId===spec.assetId&&s.id!==spec.id));if(other)throw Error('规范 ID 或资产关联冲突')
 const next={...store,specifications:[...store.specifications.filter(s=>s.id!==spec.id),structuredClone(spec)]};if(!validateAssetStore(next))throw Error('规范无效');return next
}
export function createAsset(store:AssetStore,input:{projectId:string;name:string;type:string;fileReference:string|null;source:string;origin?:Asset['origin'];independent?:boolean}):{store:AssetStore;assetId:string} {
 if(!str(input.projectId)||!str(input.name.trim())||!str(input.type))throw Error('项目、名称和类型不能为空')
 const prior=input.origin&&!input.independent?store.assets.find(a=>a.projectId===input.projectId&&a.origin?.canvasDocumentId===input.origin?.canvasDocumentId&&a.origin?.canvasObjectId===input.origin?.canvasObjectId):undefined
 if(prior)return {store,assetId:prior.id}
 const id=`asset-${crypto.randomUUID()}`,versionId=`version-${crypto.randomUUID()}`
 const version:AssetVersion={id:versionId,assetId:id,versionNumber:1,parentVersionId:null,fileReference:input.fileReference,specificationSnapshot:null,actualMetadata:null,changeNote:null,source:input.source,status:'制作中',checked:null,createdAt:new Date().toISOString()}
 const asset:Asset={id,legacyId:null,projectId:input.projectId,name:input.name.trim(),type:input.type,currentVersionId:versionId,versions:[version],...(input.origin?{origin:structuredClone(input.origin)}:{})}
 const next={...store,assets:[...store.assets,asset]};if(!validateAssetStore(next))throw Error('资产关联无效');return {store:next,assetId:id}
}
export function selectCurrentVersion(store:AssetStore,assetId:string,versionId:string):AssetStore {
 const asset=store.assets.find(a=>a.id===assetId);if(!asset?.versions.some(v=>v.id===versionId))throw Error('资产版本不存在')
 return {...store,assets:store.assets.map(a=>a.id===assetId?{...a,currentVersionId:versionId}:a)}
}
export function appendVersion(store:AssetStore,assetId:string,options:{parentVersionId:string;fileReference:string|null;changeNote:string;source:string;approval?:{reviewId:string;projectId:string;workflowRunId:string;nodeRunId:string;status:'approved'}}):AssetStore {
 const approval=options.approval;if(approval&&(!str(approval.reviewId)||!str(approval.projectId)||!str(approval.workflowRunId)||!str(approval.nodeRunId)||approval.status!=='approved'))throw Error('审核归属或状态无效')
 const applied=approval&&store.appliedReviews.find(r=>r.reviewId===approval.reviewId)
 if(applied){if(applied.assetId!==assetId||applied.projectId!==approval.projectId||applied.workflowRunId!==approval.workflowRunId||applied.nodeRunId!==approval.nodeRunId)throw Error('审核 ID 已关联其他输出');return store}
 const asset=store.assets.find(a=>a.id===assetId);const parent=asset?.versions.find(v=>v.id===options.parentVersionId);if(!asset||!parent)throw Error('资产或父版本不存在')
 if(approval&&approval.projectId!==asset.projectId)throw Error('审核归属或状态无效')
 const spec=store.specifications.find(s=>s.assetId===asset.id&&s.projectId===asset.projectId)
 const version:AssetVersion={id:`version-${crypto.randomUUID()}`,assetId,versionNumber:Math.max(...asset.versions.map(v=>v.versionNumber))+1,parentVersionId:parent.id,fileReference:options.fileReference,specificationSnapshot:spec?structuredClone(spec):null,actualMetadata:options.fileReference===parent.fileReference?structuredClone(parent.actualMetadata):null,changeNote:options.changeNote,source:options.source,status:'制作中',checked:null,createdAt:new Date().toISOString()}
 const review:AppliedReview|undefined=approval?{reviewId:approval.reviewId,projectId:approval.projectId,assetId,workflowRunId:approval.workflowRunId,nodeRunId:approval.nodeRunId,versionId:version.id}:undefined
 const next:AssetStore={...store,assets:store.assets.map(a=>a.id===assetId?{...a,currentVersionId:version.id,versions:[...a.versions,version]}:a),appliedReviews:review?[...store.appliedReviews,review]:store.appliedReviews}
 if(!validateAssetStore(next))throw Error('版本关联无效');return next
}
