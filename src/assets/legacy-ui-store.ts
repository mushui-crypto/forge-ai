/** Legacy shared Dashboard/Community presentation storage. Formal Asset and Export pages do not consume this module; preserve its unrelated historical fields. */
export type LegacyVersion={number:number;status:'制作中'|'待审核'|'需修改'|'已通过';source:string;note?:string;checked?:boolean;image?:string}
export type LegacyAsset={id:string;project:string;name:string;type:string;versions:LegacyVersion[]}
export type LegacyAssetData={assets:LegacyAsset[];exports:string[]}
const key='forge-demo-data-v1'
export function loadLegacyAssetData(fallback:LegacyAssetData):{value:LegacyAssetData;error:string;raw:string|null}{
 let raw:string|null=null
 try{raw=localStorage.getItem(key);if(raw===null)return {value:fallback,error:'',raw};const value:unknown=JSON.parse(raw);if(value&&typeof value==='object'&&'assets'in value&&'exports'in value&&Array.isArray(value.assets)&&Array.isArray(value.exports)&&value.assets.every((a:LegacyAsset)=>a&&typeof a.id==='string'&&typeof a.project==='string'&&typeof a.name==='string'&&typeof a.type==='string'&&Array.isArray(a.versions)&&a.versions.length>0&&a.versions.every((v:LegacyVersion)=>v&&typeof v.number==='number'&&Number.isFinite(v.number)&&['制作中','待审核','需修改','已通过'].includes(v.status)&&typeof v.source==='string'&&(v.note===undefined||typeof v.note==='string')&&(v.image===undefined||typeof v.image==='string')&&(v.checked===undefined||typeof v.checked==='boolean')))&&value.exports.every((x:unknown)=>typeof x==='string'))return {value:{assets:value.assets,exports:value.exports},error:'',raw};return {value:fallback,error:'旧资产数据格式不受支持，原始数据未覆盖。',raw}}catch{return {value:fallback,error:'无法读取旧资产数据，原始数据未覆盖。',raw}}
}
export function saveLegacyAssetData(value:LegacyAssetData,expectedRaw:string|null):string{
 const raw=localStorage.getItem(key);if(raw!==expectedRaw)throw new Error('旧资产数据已在其他页面更改，请重新读取。')
 const original=raw===null?{}:JSON.parse(raw) as Record<string,unknown>,next=JSON.stringify({...original,assets:value.assets,exports:value.exports});localStorage.setItem(key,next);return next
}
