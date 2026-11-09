import { contractError, fail, ok, type AsyncResult } from '../result/result.ts'

type StorageCapabilities={estimateAvailable:boolean;persistAvailable:boolean;persistedAvailable:boolean}
export function storageCapabilities(storage:StorageManager | undefined = typeof navigator==='undefined'?undefined:navigator.storage):StorageCapabilities {
  return {estimateAvailable:typeof storage?.estimate==='function',persistAvailable:typeof storage?.persist==='function',persistedAvailable:typeof storage?.persisted==='function'}
}
export async function estimateStorage(storage:StorageManager | undefined = typeof navigator==='undefined'?undefined:navigator.storage):AsyncResult<StorageEstimate|null> {
  if(typeof storage?.estimate!=='function')return ok(null)
  try{return ok(await storage.estimate())}catch(cause){return fail(contractError('STORAGE_UNAVAILABLE','无法估算浏览器存储空间。',true,{cause}))}
}
// Explicit call only; persistence is a browser decision and may be declined.
export async function requestPersistentStorage(storage:StorageManager | undefined = typeof navigator==='undefined'?undefined:navigator.storage):AsyncResult<boolean|null> {
  if(typeof storage?.persist!=='function')return ok(null)
  try{return ok(await storage.persist())}catch(cause){return fail(contractError('STORAGE_UNAVAILABLE','无法请求浏览器持久存储。',true,{cause}))}
}
