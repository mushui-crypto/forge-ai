import {contractError,fail,ok,type Result} from '../../infrastructure/result/result.ts'
const exact=new Set(['forge-demo-data-v1','forge-current-project','forge-home-drafts','forge-execution-v1','forge-agent-tasks-v1'])
const prefixes=['forge-canvas-v1-','forge-workflow-']
export function isLegacyMockKey(key:string):boolean{return exact.has(key)||prefixes.some(prefix=>key.startsWith(prefix)&&key.length>prefix.length)}
export function previewLegacyReset(storage:Pick<Storage,'length'|'key'>):Result<string[]>{
 if(import.meta.env?.DEV!==true)return fail(contractError('READ_ONLY','重置工具只在开发环境可用。',false))
 try{const keys:string[]=[];for(let i=0;i<storage.length;i++){const key=storage.key(i);if(key&&isLegacyMockKey(key))keys.push(key)}return ok(keys.sort())}catch{return fail(contractError('STORAGE_UNAVAILABLE','无法读取本地存储。',true))}
}
/** Call only after displaying the exact preview to the user. Never touches IndexedDB. */
export function resetLegacyMock(storage:Pick<Storage,'length'|'key'|'removeItem'>,confirmedKeys:readonly string[]):Result<string[]>{
 const preview=previewLegacyReset(storage);if(!preview.ok)return preview
 if(JSON.stringify(preview.value)!==JSON.stringify([...confirmedKeys].sort()))return fail(contractError('REVISION_CONFLICT','清理范围已变化，请重新查看。',true))
 try{for(const key of preview.value)storage.removeItem(key);return ok(preview.value)}catch{return fail(contractError('STORAGE_UNAVAILABLE','清理未全部完成，请重新检查清理范围。',true))}
}
