import type { LockContext, WriteGuard } from '../concurrency/lock-types.ts'
import type { IdScope } from '../identity/id-types.ts'
import { contractError, fail, ok, type AsyncResult, type ContractError, type Result } from '../result/result.ts'

export const DATABASE_NAME = 'forge-p045-infrastructure'
export const DATABASE_VERSION = 4
const V2_STORES = ['id_registry','legacy_id_mappings','materials','material_metadata','material_pin_receipts','command_receipts','operation_journal'] as const
const V3_STORES = ['project_directory','projects','canvas_documents','assets','tasks','workflow_definitions','workflow_executions','review_records'] as const
export const STORES = [...V2_STORES,...V3_STORES,'export_records','export_files'] as const
export type Store = typeof STORES[number]
export class StorageFailure extends Error {
  readonly detail: ContractError
  constructor(detail: ContractError) { super(detail.message);this.detail=detail }
}
export function storageError(cause: unknown): ContractError {
  if (cause instanceof StorageFailure) return cause.detail
  const name = cause instanceof Error || (typeof DOMException !== 'undefined' && cause instanceof DOMException) ? cause.name : ''
  if (name === 'VersionError') return contractError('UNSUPPORTED_SCHEMA','数据库版本不受支持，已保留原始数据。',false,{cause})
  if (name === 'QuotaExceededError') return contractError('STORAGE_UNAVAILABLE','浏览器存储空间不足，数据未提交。',true,{cause})
  return contractError('STORAGE_UNAVAILABLE','浏览器存储不可用或事务失败，数据未提交。',true,{cause})
}
const request = <T>(r: IDBRequest<T>): Promise<T> => new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})
const keyPaths:Record<Store,string>={id_registry:'idKey',legacy_id_mappings:'legacyKey',materials:'materialId',material_metadata:'materialId',material_pin_receipts:'receiptKey',command_receipts:'commandKey',operation_journal:'operationKey',project_directory:'id',projects:'id',canvas_documents:'id',assets:'id',tasks:'id',workflow_definitions:'id',workflow_executions:'id',review_records:'id',export_records:'id',export_files:'id'}
function validSchema(db:IDBDatabase,tx:IDBTransaction,version:number):boolean {
  const expected=version===1?V2_STORES.filter(name=>name!=='operation_journal'):version===2?V2_STORES:version===3?[...V2_STORES,...V3_STORES]:STORES
  if(db.objectStoreNames.length!==expected.length||expected.some(name=>!db.objectStoreNames.contains(name)))return false
  for(const name of expected)if(tx.objectStore(name).keyPath!==keyPaths[name])return false
  const ids=tx.objectStore('id_registry'),legacy=tx.objectStore('legacy_id_mappings')
  const pins=tx.objectStore('material_pin_receipts')
  if(version>=3){
    const journal=tx.objectStore('operation_journal')
    if(!journal.indexNames.contains('commandKey')||!journal.index('commandKey').unique||!journal.indexNames.contains('scopeKey'))return false
    for(const name of V3_STORES.filter(name=>name!=='project_directory'))if(!tx.objectStore(name).indexNames.contains('projectId'))return false
    if(!tx.objectStore('assets').indexNames.contains('materialIds')||!tx.objectStore('canvas_documents').indexNames.contains('materialIds')||!tx.objectStore('workflow_executions').indexNames.contains('taskRunId')||!tx.objectStore('review_records').indexNames.contains('taskRunId'))return false
  }
  if(version===4){for(const name of ['export_records','export_files'] as const){if(!tx.objectStore(name).indexNames.contains('projectId'))return false}if(!tx.objectStore('export_files').indexNames.contains('exportId')||!tx.objectStore('export_files').index('exportId').unique)return false}
  return (version===1 || (pins.indexNames.contains('materialId') && pins.index('materialId').keyPath==='materialId' && !pins.index('materialId').unique))
    && ids.indexNames.contains('allocationKey') && ids.index('allocationKey').unique && ids.index('allocationKey').keyPath==='allocationKey'
    && legacy.indexNames.contains('mappingCommandKey') && legacy.index('mappingCommandKey').unique && legacy.index('mappingCommandKey').keyPath==='mappingCommandKey'
    && legacy.indexNames.contains('targetKey') && legacy.index('targetKey').unique && legacy.index('targetKey').keyPath==='targetKey'
}
export interface TransactionAccess {
  get<T>(store:Store,key:IDBValidKey):Promise<T | undefined>
  getFromIndex<T>(store:Store,index:string,key:IDBValidKey):Promise<T | undefined>
  getAll<T>(store:Store):Promise<T[]>
  getAllFromIndex<T>(store:Store,index:string,key:IDBValidKey):Promise<T[]>
  add(store:Store,value:unknown):Promise<IDBValidKey>
  put(store:Store,value:unknown):Promise<IDBValidKey>
  delete(store:Store,key:IDBValidKey):Promise<void>
}
export class DatabaseManager {
  private connection: IDBDatabase | null = null
  private readonly guard:WriteGuard
  private readonly factory:IDBFactory | undefined
  readonly name:string
  private readonly version:number
  constructor(guard:WriteGuard, factory:IDBFactory | undefined = globalThis.indexedDB, name = DATABASE_NAME, version = DATABASE_VERSION) {this.guard=guard;this.factory=factory;this.name=name;this.version=version}
  async initialize(context:LockContext):AsyncResult<void> {return this.open(context,{initialize:true})}
  async open(context:LockContext,options:{initialize?:boolean}={}):AsyncResult<void> {
    if (this.connection) return ok(undefined)
    const checked = this.guard.check(context,{kind:'global'})
    if (!checked.ok) return checked
    if (!this.factory) return fail(contractError('STORAGE_UNAVAILABLE','IndexedDB 不可用。',true))
    if(this.version!==DATABASE_VERSION)return fail(contractError('UNSUPPORTED_SCHEMA','数据库版本不受支持。',false))
    return new Promise(resolve=>{
      let done=false
      const finish=(result:Result<void>)=>{if(!done){done=true;resolve(result)}}
      let r:IDBOpenDBRequest
      try {r=this.factory!.open(this.name,this.version)} catch(cause) {finish(fail(storageError(cause)));return}
      r.onblocked=()=>finish(fail(contractError('STORAGE_UNAVAILABLE','数据库升级被其他标签页阻塞，请关闭旧连接后重试。',true)))
      r.onupgradeneeded=(event)=>{
        const permission=this.guard.check(context,{kind:'global'})
        if(done || !permission.ok) {r.transaction?.abort();if(!permission.ok)finish(permission);return}
        const db=r.result
        if(event.oldVersion===0&&!options.initialize){r.transaction?.abort();finish(fail(contractError('STORAGE_UNAVAILABLE','数据库未初始化或已被清除；请检查备份后显式初始化。',false)));return}
        if (![0,1,2,3].includes(event.oldVersion)) {r.transaction?.abort();finish(fail(contractError('UNSUPPORTED_SCHEMA','缺少明确的数据库升级方案。',false)));return}
        try {
          const check=()=>{const result=this.guard.check(context,{kind:'global'});if(!result.ok)throw new StorageFailure(result.error)}
          if(event.oldVersion===0){
          check();const ids=db.createObjectStore('id_registry',{keyPath:'idKey'});check();ids.createIndex('allocationKey','allocationKey',{unique:true})
          check();const legacy=db.createObjectStore('legacy_id_mappings',{keyPath:'legacyKey'});check();legacy.createIndex('mappingCommandKey','mappingCommandKey',{unique:true});check();legacy.createIndex('targetKey','targetKey',{unique:true})
          check();db.createObjectStore('materials',{keyPath:'materialId'})
          check();db.createObjectStore('material_metadata',{keyPath:'materialId'})
          check();db.createObjectStore('material_pin_receipts',{keyPath:'receiptKey'})
          check();db.createObjectStore('command_receipts',{keyPath:'commandKey'})
          } else {
            if(!validSchema(db,r.transaction!,event.oldVersion))throw new StorageFailure(contractError('UNSUPPORTED_SCHEMA','旧版数据库结构不受支持，未修改。',false))
          }
          if(event.oldVersion<2){
          check();r.transaction!.objectStore('material_pin_receipts').createIndex('materialId','materialId',{unique:false})
          check();db.createObjectStore('operation_journal',{keyPath:'operationKey'})
          }
          if(event.oldVersion<3){
          check();const journal=r.transaction!.objectStore('operation_journal');check();journal.createIndex('commandKey','commandKey',{unique:true});check();journal.createIndex('scopeKey','scopeKey',{unique:false})
          check();db.createObjectStore('project_directory',{keyPath:'id'})
          for(const name of V3_STORES.filter(name=>name!=='project_directory')){
            check();const store=db.createObjectStore(name,{keyPath:'id'});check();store.createIndex('projectId','projectId',{unique:false})
            if(name==='assets'||name==='canvas_documents'){check();store.createIndex('materialIds','materialIds',{multiEntry:true})}
            if(name==='assets'){check();store.createIndex('canvasObjectIds','canvasObjectIds',{multiEntry:true})}
            if(name==='tasks'){check();store.createIndex('runIds','runIds',{multiEntry:true})}
            if(name==='workflow_executions'||name==='review_records'){check();store.createIndex('taskRunId','taskRunId',{unique:false})}
          }
          }
          for(const name of ['export_records','export_files'] as const){check();const store=db.createObjectStore(name,{keyPath:'id'});check();store.createIndex('projectId','projectId',{unique:false});if(name==='export_files'){check();store.createIndex('exportId','exportId',{unique:true})}}
        } catch(cause) {r.transaction?.abort();finish(fail(storageError(cause)))}
      }
      r.onerror=()=>finish(fail(storageError(r.error)))
      r.onsuccess=()=>{
        if(done){r.result.close();return}
        const permission=this.guard.check(context,{kind:'global'})
        if(!permission.ok){r.result.close();finish(permission);return}
        try{if(!validSchema(r.result,r.result.transaction([...STORES],'readonly'),DATABASE_VERSION)){r.result.close();finish(fail(contractError('UNSUPPORTED_SCHEMA','数据库结构不受支持。',false)));return}}catch(cause){r.result.close();finish(fail(storageError(cause)));return}
        this.connection=r.result
        this.connection.onversionchange=()=>{this.connection?.close();this.connection=null}
        finish(ok(undefined))
      }
    })
  }
  async openReadOnly():AsyncResult<void> {
    if(this.connection)return ok(undefined)
    if(!this.factory)return fail(contractError('STORAGE_UNAVAILABLE','IndexedDB 不可用。',true))
    return new Promise(resolve=>{
      let done=false
      const finish=(result:Result<void>)=>{if(!done){done=true;resolve(result)}}
      let r:IDBOpenDBRequest
      try{r=this.factory!.open(this.name,this.version)}catch(cause){finish(fail(storageError(cause)));return}
      r.onblocked=()=>finish(fail(contractError('STORAGE_UNAVAILABLE','数据库被其他标签页阻塞。',true)))
      r.onupgradeneeded=(event)=>{r.transaction?.abort();finish(fail(contractError(event.oldVersion===0?'STORAGE_UNAVAILABLE':'UNSUPPORTED_SCHEMA','数据库不存在或需要升级；只读模式不能初始化。',false)))}
      r.onerror=()=>finish(fail(storageError(r.error)))
      r.onsuccess=()=>{if(done){r.result.close();return}try{if(!validSchema(r.result,r.result.transaction([...STORES],'readonly'),DATABASE_VERSION)){r.result.close();finish(fail(contractError('UNSUPPORTED_SCHEMA','数据库结构不受支持。',false)));return}}catch(cause){r.result.close();finish(fail(storageError(cause)));return}this.connection=r.result;this.connection.onversionchange=()=>{this.connection?.close();this.connection=null};finish(ok(undefined))}
    })
  }
  close():void {this.connection?.close();this.connection=null}
  async transaction<T>(stores:Store[],mode:IDBTransactionMode,work:(tx:TransactionAccess)=>Promise<T>, write?:{context:LockContext;scope:IdScope;operationId?:string}):AsyncResult<T> {
    if (!this.connection) return fail(contractError('STORAGE_UNAVAILABLE','数据库尚未打开或连接已关闭。',true))
    if (mode==='readwrite') {
      if(!write) return fail(contractError('LOCK_LOST','写入缺少锁上下文。',false))
      const permission=this.guard.check(write.context,write.scope);if(!permission.ok)return permission
    }
    let tx:IDBTransaction
    try {tx=this.connection.transaction(stores,mode)} catch(cause) {return fail(storageError(cause))}
    let reason:unknown
    let committed=false
    const uncertain=()=>fail<T>(contractError('RECOVERY_REQUIRED','事务可能已提交，请查询收据后恢复。',false,{recoveryId:write?.operationId}))
    const completed=new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>{committed=true;resolve()};tx.onabort=()=>reject(reason ?? tx.error ?? new DOMException('transaction aborted','AbortError'));tx.onerror=()=>{}})
    // Avoid an unhandled rejection if the transaction aborts before work returns.
    void completed.catch(()=>{})
    const ensure=()=>{if(mode!=='readwrite'||!write)throw new StorageFailure(contractError('LOCK_LOST','写入缺少锁上下文。',false));const result=this.guard.check(write.context,write.scope);if(!result.ok)throw new StorageFailure(result.error)}
    const access:TransactionAccess={
      get:<U>(store:Store,key:IDBValidKey)=>request(tx.objectStore(store).get(key)) as Promise<U | undefined>,
      getFromIndex:<U>(store:Store,index:string,key:IDBValidKey)=>request(tx.objectStore(store).index(index).get(key)) as Promise<U | undefined>,
      getAll:<U>(store:Store)=>request(tx.objectStore(store).getAll()) as Promise<U[]>,
      getAllFromIndex:<U>(store:Store,index:string,key:IDBValidKey)=>request(tx.objectStore(store).index(index).getAll(key)) as Promise<U[]>,
      add:(store,value)=>{ensure();return request(tx.objectStore(store).add(value))},
      put:(store,value)=>{ensure();return request(tx.objectStore(store).put(value))},
      delete:async(store,key)=>{ensure();await request(tx.objectStore(store).delete(key))},
    }
    try {
      const value=await work(access)
      if(mode==='readwrite'&&committed)return uncertain()
      if(mode==='readwrite')ensure()
      await completed
      return ok(value)
    } catch(cause) {
      reason=cause
      try {tx.abort()} catch { /* already completed or aborted */ }
      try {await completed} catch { /* mapped below */ }
      if(committed && mode==='readwrite')return uncertain()
      return fail(storageError(cause))
    }
  }
}
