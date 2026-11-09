import type {LockContext,WriteGuard} from '../concurrency/lock-types.ts'
import {DatabaseManager,StorageFailure,type Store,type TransactionAccess} from '../database/database.ts'
import {key,scopeKey,type Allocation} from '../identity/persistent-id-generator.ts'
import type {IdNamespace,IdScope} from '../identity/id-types.ts'
import {contractError,fail,ok,type AsyncResult,type ContractErrorCode} from '../result/result.ts'
import {validateCommandReceipt,validateProjectCommandOperation} from '../validation/scope-validator.ts'
import type {CommandReceipt,WriteBatch,ProjectCommandOperation} from './contract.ts'
export type AggregateRow<T>={id:string;projectId:string;revision:number;data:T;receipts:CommandReceipt[];receiptRevisions:Record<string,number>;[key:string]:unknown}
export type RepositoryConfig={db:DatabaseManager;guard:WriteGuard;context:LockContext}
export const isString=(x:unknown):x is string=>typeof x==='string'&&x.trim().length>0
export const isObject=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)
export const isDate=(x:unknown):boolean=>typeof x==='string'&&Number.isFinite(Date.parse(x))
export function isJson(x:unknown,seen=new Set<object>()):boolean{if(x===null||typeof x==='string'||typeof x==='boolean')return true;if(typeof x==='number')return Number.isFinite(x);if(!x||typeof x!=='object'||seen.has(x)||Object.getPrototypeOf(x)!==Object.prototype&& !Array.isArray(x))return false;seen.add(x);const valid=Array.isArray(x)?x.every(value=>isJson(value,seen)):Object.values(x).every(value=>isJson(value,seen));seen.delete(x);return valid}
export const err=(code:ContractErrorCode,message:string,recoveryId?:string):never=>{throw new StorageFailure(contractError(code,message,false,{recoveryId}))}
export const stable=(x:unknown):string=>{if(Array.isArray(x))return `[${x.map(stable).join(',')}]`;if(x&&typeof x==='object')return `{${Object.keys(x).sort().map(k=>`${JSON.stringify(k)}:${stable((x as Record<string,unknown>)[k])}`).join(',')}}`;return JSON.stringify(x)}
export const same=(a:unknown,b:unknown):boolean=>stable(a)===stable(b)
export const projectScope=(projectId:string):IdScope=>({kind:'project',projectId})
export function validateReceipt(receipt:CommandReceipt,projectId:string,allowGlobal=false):void {
 const scoped=validateCommandReceipt(receipt);if(!scoped.ok)throw new StorageFailure(scoped.error)
 if(scoped.value.kind==='global'&&!allowGlobal)err('PROJECT_MISMATCH','该聚合不接受全局收据。')
 if(scoped.value.kind==='project'&&scoped.value.projectId!==projectId)err('PROJECT_MISMATCH','收据项目不匹配。')
 if(!isString(receipt.operationId)||!isString(receipt.service)||!isString(receipt.operationName)||!isString(receipt.idempotencyKey)||!isString(receipt.payloadHash)||!isDate(receipt.committedAt)||!isJson(receipt.resultSnapshot))err('VALIDATION_ERROR','命令收据无效。')
}
export async function requireAllocated(tx:TransactionAccess,namespace:IdNamespace,id:string,scope:IdScope):Promise<void>{
 const record=await tx.get<Allocation>('id_registry',key(namespace,id))
 if(!record||record.id!==id||record.namespace!==namespace||record.scopeKey!==scopeKey(scope))err('VALIDATION_ERROR','实体 ID 尚未在正确作用域分配。')
}
export async function requireProject(tx:TransactionAccess,projectId:string):Promise<void>{const p=await tx.get<AggregateRow<unknown>>('projects',projectId);if(!p||p.projectId!==projectId)err('NOT_FOUND','项目不存在。')}
export async function requireJournal(tx:TransactionAccess,receipt:CommandReceipt,projectId:string,store:Store,id:string):Promise<void>{
 const allowGlobal=store==='project_directory'||store==='projects'
 validateReceipt(receipt,projectId,allowGlobal)
 const scope=receipt.commandScope,entry=await tx.get<{operation:ProjectCommandOperation}>('operation_journal',key(scopeKey(scope),receipt.operationId))
 if(!entry)return err('RECOVERY_REQUIRED','缺少预备操作日志。',receipt.operationId)
 const op=entry.operation
 const validOperation=validateProjectCommandOperation(op);if(!validOperation.ok)throw new StorageFailure(validOperation.error)
 if(!same(op.commandScope,receipt.commandScope)||op.projectId!==receipt.projectId)err('PROJECT_MISMATCH','收据与操作日志作用域不匹配。')
 if(op.id!==receipt.operationId||op.targetProjectId!==projectId||op.service!==receipt.service||op.operationName!==receipt.operationName||op.idempotencyKey!==receipt.idempotencyKey||op.payloadHash!==receipt.payloadHash)err('IDEMPOTENCY_CONFLICT','收据与操作日志不匹配。')
 if(receipt.commandScope.kind==='global'&&(op.service!=='ProjectService'||op.operationName!=='create'))err('VALIDATION_ERROR','全局收据仅允许项目创建。')
 if(op.state!=='prepared'&&op.state!=='domain_committed')err('INVALID_TRANSITION','日志状态不允许领域写入。')
 const types:Partial<Record<Store,string>>={projects:'project',canvas_documents:'canvas',assets:'asset',tasks:'task',workflow_definitions:'workflow',workflow_executions:'workflow',review_records:'review',export_records:'export',project_directory:'project_directory'}
 if(!op.targets.some(target=>target.repository===types[store]&&target.aggregateId===id))err('PROJECT_MISMATCH','领域写入不是日志声明的目标。')
}
export function replay<T>(old:AggregateRow<T>|undefined,b:WriteBatch<unknown,CommandReceipt>):number|null {
 if(!old)return null
 if(old.projectId!==b.projectId)err('PROJECT_MISMATCH','记录属于其他项目。')
 const receipt=old.receipts.find(item=>item.operationId===b.receipt.operationId)
 if(receipt){const identity=(r:CommandReceipt)=>({operationId:r.operationId,commandScope:r.commandScope,projectId:r.projectId,service:r.service,operationName:r.operationName,idempotencyKey:r.idempotencyKey,payloadHash:r.payloadHash});if(!same(identity(receipt),identity(b.receipt)))err('IDEMPOTENCY_CONFLICT','同一操作的收据不一致。');const original=old.receiptRevisions?.[receipt.operationId];if(!Number.isInteger(original))return err('CORRUPT_DATA','缺少原收据版本。');return original}
 if(b.expectedRevision!==old.revision)err('REVISION_CONFLICT','聚合版本已变化。')
 return null
}
export function createRow<T>(old:AggregateRow<T>|undefined,b:WriteBatch<unknown,CommandReceipt>,data:T,extra:Record<string,unknown>={}):AggregateRow<T>{
 if(!old&&b.expectedRevision!==null)err('REVISION_CONFLICT','创建时预期版本必须为空。')
 const revision=(old?.revision??0)+1
 return {id:b.aggregateId,projectId:b.projectId,revision,data,receipts:[...(old?.receipts??[]),b.receipt],receiptRevisions:{...(old?.receiptRevisions??{}),[b.receipt.operationId]:revision},...extra}
}
export const boundary=<T>(fn:()=>AsyncResult<T>):AsyncResult<T>=>{try{return fn().catch(cause=>fail(cause instanceof StorageFailure?cause.detail:contractError('VALIDATION_ERROR','数据参数无效。',false,{cause})))}catch(cause){return Promise.resolve(fail(cause instanceof StorageFailure?cause.detail:contractError('VALIDATION_ERROR','数据参数无效。',false,{cause})))}}
export async function lookupReceipt<T>(config:RepositoryConfig,store:Store,q:{projectId:string;aggregateId:string;operationId:string}):AsyncResult<CommandReceipt|null>{
 const r=await config.db.transaction([store],'readonly',tx=>tx.get<AggregateRow<T>>(store,q.aggregateId));if(!r.ok)return r
 if(!r.value)return ok(null);if(r.value.projectId!==q.projectId)return fail(contractError('PROJECT_MISMATCH','记录属于其他项目。',false));return ok(r.value.receipts.find(item=>item.operationId===q.operationId)??null)
}
export async function lookupRevision<T>(config:RepositoryConfig,store:Store,q:{projectId:string;aggregateId:string}):AsyncResult<number>{
 const r=await config.db.transaction([store],'readonly',tx=>tx.get<AggregateRow<T>>(store,q.aggregateId));if(!r.ok)return r
 if(!r.value)return fail(contractError('NOT_FOUND','聚合不存在。',false));if(r.value.projectId!==q.projectId)return fail(contractError('PROJECT_MISMATCH','记录属于其他项目。',false));return ok(r.value.revision)
}
export const allStores:Store[]=['projects','project_directory','canvas_documents','assets','tasks','workflow_definitions','workflow_executions','review_records','id_registry','operation_journal','material_metadata','materials','material_pin_receipts','export_records','export_files']
