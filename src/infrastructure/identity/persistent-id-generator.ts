import type { BrowserLocks, LockContext, LockManager, WriteGuard } from '../concurrency/lock-types.ts'
import { DatabaseManager, StorageFailure, type TransactionAccess } from '../database/database.ts'
import { contractError, fail, ok, type AsyncResult } from '../result/result.ts'
import { validateScope } from '../validation/scope-validator.ts'
import { createCandidateGenerator } from './id-generator.ts'
import { ID_NAMESPACES, type IdGenerator, type IdNamespace, type IdScope, type LegacyId } from './id-types.ts'

export const key = (...values:unknown[]):string => JSON.stringify(values)
export const scopeKey = (scope:IdScope):string => scope.kind==='global' ? key('global') : key('project',scope.projectId)
const good=(s:unknown):s is string=>typeof s==='string' && s.trim().length>0
const invalid=()=>new StorageFailure(contractError('VALIDATION_ERROR','ID 分配参数无效。',false))
const conflict=()=>new StorageFailure(contractError('IDEMPOTENCY_CONFLICT','幂等键与已有输入冲突。',false))
const collision=()=>new StorageFailure(contractError('ID_COLLISION','ID 已被占用。',true))
const corrupt=()=>new StorageFailure(contractError('CORRUPT_DATA','ID 注册表记录损坏，未修改原始数据。',false))
export type Allocation = {idKey:string;allocationKey:string;scopeKey:string;namespace:IdNamespace;id:string;actorId:string;idempotencyKey:string;payloadHash:string}
export type AllocationInput = Parameters<IdGenerator['allocate']>[0]
export function allocationKey(c:Pick<AllocationInput,'scope'|'namespace'|'idempotencyKey'>):string {return key(scopeKey(c.scope),c.namespace,c.idempotencyKey)}
export function validInput(c:AllocationInput):boolean {
  if(!validateScope(c.scope).ok || !ID_NAMESPACES.includes(c.namespace) || !good(c.actorId) || !good(c.idempotencyKey) || !good(c.payloadHash))return false
  const prefix=c.namespace==='material'?'':`${c.namespace}-`
  return good(c.candidate) && c.candidate.startsWith(prefix) && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(c.candidate.slice(prefix.length))
}
export async function reserveCandidate(tx:TransactionAccess,c:AllocationInput):Promise<{id:string}> {
  if(!validInput(c))throw invalid()
  const ak=allocationKey(c)
  const existing=await tx.getFromIndex<Allocation>('id_registry','allocationKey',ak)
  if(existing){
    if(existing.idKey!==key(c.namespace,existing.id)||existing.allocationKey!==ak||existing.scopeKey!==scopeKey(c.scope)||existing.namespace!==c.namespace||!good(existing.actorId)||existing.idempotencyKey!==c.idempotencyKey||!good(existing.payloadHash)||!validInput({...c,candidate:existing.id}))throw corrupt()
    if(existing.actorId!==c.actorId||existing.payloadHash!==c.payloadHash)throw conflict();return {id:existing.id}
  }
  const idKey=key(c.namespace,c.candidate)
  if(await tx.get<Allocation>('id_registry',idKey))throw collision()
  await tx.add('id_registry',{idKey,allocationKey:ak,scopeKey:scopeKey(c.scope),namespace:c.namespace,id:c.candidate,actorId:c.actorId,idempotencyKey:c.idempotencyKey,payloadHash:c.payloadHash} satisfies Allocation)
  return {id:c.candidate}
}
export async function withRegistryLock<T>(guard:WriteGuard,context:LockContext,scope:IdScope,locks:BrowserLocks | null | undefined,work:()=>AsyncResult<T>):AsyncResult<T> {
  const permission=guard.check(context,scope);if(!permission.ok)return permission
  if(!locks)return fail(contractError('READ_ONLY','安全 ID 注册表锁不可用。',false))
  let entered=false
  let timedOut=false
  const abort=new AbortController()
  const timer=setTimeout(()=>{timedOut=true;abort.abort()},10000)
  try {
    return await locks.request('forge:p045:id-registry',{mode:'exclusive',signal:abort.signal},async lock=>{
      clearTimeout(timer)
      if(timedOut)return fail(contractError('LOCK_TIMEOUT','获取 ID 注册表锁超时。',true))
      if(!lock)return fail(contractError('LOCK_UNAVAILABLE','无法取得 ID 注册表锁。',true))
      const check=guard.check(context,scope);if(!check.ok)return check
      entered=true
      return work()
    })
  } catch(cause) {return fail(contractError(timedOut&&!entered?'LOCK_TIMEOUT':entered?'LOCK_LOST':'LOCK_UNAVAILABLE','ID 注册表锁不可用；请查询原分配结果后重试。',true,{cause}))}
  finally {clearTimeout(timer)}
}
type LegacyRecord={legacyKey:string;mappingCommandKey:string;targetKey:string;scopeKey:string;namespace:IdNamespace;legacyId:LegacyId;rawSnapshotRef:string;actorId:string;idempotencyKey:string;payloadHash:string;id:string}
export function createPersistentIdGenerator(config:{db:DatabaseManager;guard:WriteGuard;context:LockContext;locks?:BrowserLocks|null;lockManager?:LockManager}):IdGenerator {
  const {db,guard,context}=config
  const locks=config.locks===undefined?(typeof navigator==='undefined'?null:navigator.locks??null):config.locks
  const candidate=createCandidateGenerator()
  return {
    candidate:candidate.candidate,
    async allocate(c){
      if(!validInput(c))return fail(invalid().detail)
      if(c.scope.kind==='global'&&c.namespace==='project'){
        const prior=await db.transaction(['id_registry'],'readonly',tx=>tx.getFromIndex<Allocation>('id_registry','allocationKey',allocationKey(c)))
        if(!prior.ok)return prior
        const entry=prior.value
        if(entry&&(entry.allocationKey!==allocationKey(c)||entry.idKey!==key(c.namespace,entry.id)||entry.scopeKey!==scopeKey(c.scope)||entry.namespace!==c.namespace||!good(entry.actorId)||entry.idempotencyKey!==c.idempotencyKey||!good(entry.payloadHash)||!validInput({...c,candidate:entry.id})))return fail(corrupt().detail)
        if(entry&&(entry.actorId!==c.actorId||entry.payloadHash!==c.payloadHash))return fail(conflict().detail)
        const project=guard.check(context,{kind:'project',projectId:entry?.id??c.candidate});if(!project.ok)return project
      }
      return withRegistryLock(guard,context,c.scope,locks,()=>db.transaction(['id_registry'],'readwrite',tx=>reserveCandidate(tx,c),{context,scope:c.scope}))
    },
    async isAllocated(q){
      if(!validateScope(q.scope).ok||!ID_NAMESPACES.includes(q.namespace)||!good(q.id))return fail(invalid().detail)
      const result=await db.transaction(['id_registry'],'readonly',tx=>tx.get<Allocation>('id_registry',key(q.namespace,q.id)))
      if(!result.ok)return result
      const entry=result.value
      if(entry&&(entry.idKey!==key(q.namespace,q.id)||entry.namespace!==q.namespace||entry.id!==q.id||!good(entry.scopeKey)||!good(entry.actorId)||!good(entry.idempotencyKey)||!good(entry.payloadHash)||!good(entry.allocationKey)))return fail(corrupt().detail)
      return ok(!!entry && entry.scopeKey===scopeKey(q.scope))
    },
    async lookupAllocation(q){
      if(!validateScope(q.scope).ok||!ID_NAMESPACES.includes(q.namespace)||!good(q.actorId)||!good(q.idempotencyKey))return fail(invalid().detail)
      const result=await db.transaction(['id_registry'],'readonly',tx=>tx.getFromIndex<Allocation>('id_registry','allocationKey',allocationKey(q)))
      if(!result.ok)return result
      const entry=result.value
      if(entry&&(entry.allocationKey!==allocationKey(q)||entry.idKey!==key(q.namespace,entry.id)||entry.scopeKey!==scopeKey(q.scope)||entry.namespace!==q.namespace||!good(entry.actorId)||entry.idempotencyKey!==q.idempotencyKey||!good(entry.payloadHash)||!validInput({...q,candidate:entry.id,payloadHash:entry.payloadHash})))return fail(corrupt().detail)
      if(entry&&entry.actorId!==q.actorId)return fail(conflict().detail)
      return ok(entry?{id:entry.id,payloadHash:entry.payloadHash}:null)
    },
    async mapLegacy(c){
      if(!validateScope(c.scope).ok||!ID_NAMESPACES.includes(c.namespace)||!good(c.actorId)||!good(c.idempotencyKey)||!good(c.payloadHash)||!good(c.rawSnapshotRef)||!c.legacyId||!((c.legacyId.kind==='string'&&good(c.legacyId.value))||(c.legacyId.kind==='number'&&Number.isSafeInteger(c.legacyId.value))))return fail(invalid().detail)
        for(let attempt=0;attempt<3;attempt++){
          const proposed=candidate.candidate({namespace:c.namespace});if(!proposed.ok)return proposed
          let chosen=proposed.value
          if(c.scope.kind==='global'&&c.namespace==='project'){
            if(!config.lockManager)return fail(contractError('LOCK_UNAVAILABLE','项目历史映射需要全局目录锁和目标项目锁。',false))
            const existing=await db.transaction(['legacy_id_mappings'],'readonly',tx=>tx.getFromIndex<LegacyRecord>('legacy_id_mappings','mappingCommandKey',key(scopeKey(c.scope),c.namespace,c.idempotencyKey)))
            if(!existing.ok)return existing
            if(existing.value){if(!validInput({scope:c.scope,namespace:c.namespace,candidate:existing.value.id,idempotencyKey:c.idempotencyKey,payloadHash:c.payloadHash,actorId:c.actorId}))return fail(corrupt().detail);chosen=existing.value.id}
          }
          const execute=(activeContext:LockContext)=>withRegistryLock(guard,activeContext,c.scope,locks,()=>db.transaction(['id_registry','legacy_id_mappings'],'readwrite',async tx=>{
            const sk=scopeKey(c.scope),lk=key(sk,c.namespace,c.legacyId.kind,c.legacyId.value),mk=key(sk,c.namespace,c.idempotencyKey)
            const byCommand=await tx.getFromIndex<LegacyRecord>('legacy_id_mappings','mappingCommandKey',mk)
            if(byCommand){if(byCommand.mappingCommandKey!==mk||byCommand.scopeKey!==sk||byCommand.namespace!==c.namespace||!good(byCommand.actorId)||byCommand.idempotencyKey!==c.idempotencyKey||byCommand.targetKey!==key(c.namespace,byCommand.id)||!good(byCommand.id)||!good(byCommand.payloadHash))throw corrupt();if(byCommand.actorId!==c.actorId||byCommand.payloadHash!==c.payloadHash||byCommand.legacyKey!==lk||byCommand.rawSnapshotRef!==c.rawSnapshotRef)throw conflict();const registered=await tx.get<Allocation>('id_registry',byCommand.targetKey);if(!registered||registered.scopeKey!==sk||registered.id!==byCommand.id)throw corrupt();return {id:byCommand.id}}
            const byLegacy=await tx.get<LegacyRecord>('legacy_id_mappings',lk)
            if(byLegacy)throw new StorageFailure(contractError('MIGRATION_CONFLICT','历史 ID 已有映射，不能覆盖。',false))
            const allocated=await reserveCandidate(tx,{scope:c.scope,namespace:c.namespace,candidate:chosen,actorId:c.actorId,idempotencyKey:`legacy:${c.idempotencyKey}`,payloadHash:c.payloadHash})
            await tx.add('legacy_id_mappings',{legacyKey:lk,mappingCommandKey:mk,targetKey:key(c.namespace,allocated.id),scopeKey:sk,namespace:c.namespace,legacyId:c.legacyId,rawSnapshotRef:c.rawSnapshotRef,actorId:c.actorId,idempotencyKey:c.idempotencyKey,payloadHash:c.payloadHash,id:allocated.id} satisfies LegacyRecord)
            return allocated
          },{context:activeContext,scope:c.scope}))
          const result=c.scope.kind==='global'&&c.namespace==='project'
            ? await config.lockManager!.withProjectLock(chosen,execute,{context})
            : await execute(context)
          if(result.ok||result.error.code!=='ID_COLLISION'||attempt===2)return result
        }
        return fail(collision().detail)
    },
    async lookupLegacy(q){
      if(!validateScope(q.scope).ok||!ID_NAMESPACES.includes(q.namespace)||!q.legacyId||!((q.legacyId.kind==='string'&&good(q.legacyId.value))||(q.legacyId.kind==='number'&&Number.isSafeInteger(q.legacyId.value))))return fail(invalid().detail)
      const r=await db.transaction(['legacy_id_mappings','id_registry'],'readonly',async tx=>{const entry=await tx.get<LegacyRecord>('legacy_id_mappings',key(scopeKey(q.scope),q.namespace,q.legacyId.kind,q.legacyId.value));if(entry){const registered=await tx.get<Allocation>('id_registry',entry.targetKey);if(!registered||registered.scopeKey!==scopeKey(q.scope)||registered.id!==entry.id)throw corrupt()}return entry})
      if(!r.ok)return r
      const entry=r.value,lk=key(scopeKey(q.scope),q.namespace,q.legacyId.kind,q.legacyId.value)
      if(entry&&(entry.legacyKey!==lk||entry.scopeKey!==scopeKey(q.scope)||entry.namespace!==q.namespace||!good(entry.id)||entry.targetKey!==key(q.namespace,entry.id)))return fail(corrupt().detail)
      return ok(entry?.id??null)
    },
  }
}
