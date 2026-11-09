/** Pure, conservative conversion of the legacy Mock asset records. */
export type LegacyVersion={number:number;status:'制作中'|'待审核'|'需修改'|'已通过';source:string;note?:string;image?:string;checked?:boolean}
export type LegacyAsset={id:string|number;project:string;name:string;type:string;versions:LegacyVersion[]}
export type AssetVersion={id:string;assetId:string;versionNumber:number;parentVersionId:string|null;fileReference:string|null;specificationSnapshot:Record<string,unknown>|null;actualMetadata:Record<string,unknown>|null;changeNote:string|null;source:string;status:LegacyVersion['status'];checked:boolean|null;createdAt:string|null}
export type Asset={id:string;legacyId:string|number|null;projectId:string;name:string;type:string;currentVersionId:string;versions:AssetVersion[];origin?:{canvasDocumentId:string;canvasObjectId:string;generationTaskId:string|null}}
export type MigratedAssets={schemaVersion:1;assets:Asset[]}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const keys=(v:Record<string,unknown>,allowed:string[])=>Object.keys(v).every(k=>allowed.includes(k))
const validId=(id:unknown):id is string|number=>(typeof id==='string'&&id.length>0)||(typeof id==='number'&&Number.isSafeInteger(id))
export const legacyAssetId=(id:string|number)=>typeof id==='number'?`legacy-number:${id}`:id

/** Refuse unknown or ambiguous records instead of inventing historical values. */
export function migrateLegacyAssets(input:unknown):MigratedAssets {
 if(!object(input)||!keys(input,['projects','assets','exports'])||!Array.isArray(input.projects)||!Array.isArray(input.assets)||!Array.isArray(input.exports))throw Error('旧项目数据格式不受支持')
 const projectIds=new Set<string>()
 for(const p of input.projects){if(!object(p)||typeof p.id!=='string'||!p.id||projectIds.has(p.id))throw Error('项目 ID 无效或重复');projectIds.add(p.id)}
 const assetIds=new Set<string>()
 const assets=input.assets.map((value:unknown):Asset=>{
  if(!object(value)||!keys(value,['id','project','name','type','versions'])||!validId(value.id)||typeof value.project!=='string'||!projectIds.has(value.project)||typeof value.name!=='string'||typeof value.type!=='string'||!Array.isArray(value.versions)||!value.versions.length)throw Error('资产记录无效、字段未知或项目关联不明确')
  const id=legacyAssetId(value.id);if(assetIds.has(id))throw Error('资产 ID 映射冲突');assetIds.add(id)
  const numbers=new Set<number>()
  const versions=value.versions.map((v:unknown):AssetVersion=>{
   if(!object(v)||!keys(v,['number','status','source','note','image','checked'])||!Number.isSafeInteger(v.number)||(v.number as number)<1||numbers.has(v.number as number)||!['制作中','待审核','需修改','已通过'].includes(v.status as string)||typeof v.source!=='string'||(v.note!==undefined&&typeof v.note!=='string')||(v.image!==undefined&&typeof v.image!=='string')||(v.checked!==undefined&&typeof v.checked!=='boolean'))throw Error('资产版本无效、重复或包含未知字段')
   const number=v.number as number;numbers.add(number)
   return {id:`${id}:${number}`,assetId:id,versionNumber:number,parentVersionId:null,fileReference:(v.image as string|undefined)??null,specificationSnapshot:null,actualMetadata:null,changeNote:(v.note as string|undefined)??null,source:v.source,status:v.status as LegacyVersion['status'],checked:(v.checked as boolean|undefined)??null,createdAt:null}
  })
  return {id,legacyId:value.id,projectId:value.project,name:value.name,type:value.type,currentVersionId:versions[versions.length-1].id,versions}
 })
 return {schemaVersion:1,assets}
}
