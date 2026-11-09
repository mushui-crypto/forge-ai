import { contractError, fail, type AsyncResult, type Result } from '../result/result.ts'
import { validateScope } from '../validation/scope-validator.ts'
import type { IdScope } from '../identity/id-types.ts'
import type { BrowserLocks, LockContext, LockManager, LockOptions } from './lock-types.ts'

const GLOBAL_NAME = 'forge:p045:directory'
export const projectLockName = (projectId: string): string => `forge:p045:project:${encodeURIComponent(projectId)}`
type Lease = {active:boolean}
type ContextState = { owner:object; leases: Map<string, Lease>; operationId?:string }
const contexts = new WeakMap<object, ContextState>()

export function createLockManager(settings: { locks?: BrowserLocks | null; isReadOnly?: () => boolean } = {}): LockManager {
  const owner = {}
  const locks = settings.locks === undefined ? (typeof navigator === 'undefined' ? null : navigator.locks ?? null) : settings.locks
  const available = () => !!locks && typeof locks.request === 'function' && !settings.isReadOnly?.()
  const unavailable = () => fail(contractError('READ_ONLY', '当前环境不支持安全写入或处于只读模式。', false))
  const nameFor = (scope: IdScope) => scope.kind === 'global' ? GLOBAL_NAME : projectLockName(scope.projectId)
  const lookup = (context: LockContext | undefined) => context && contexts.get(context)
  const guard = {
    check(context: LockContext | undefined, scope: IdScope): Result<void> {
      if (!available()) return unavailable()
      const checked = validateScope(scope)
      if (!checked.ok) return checked
      const state = lookup(context)
      if (!state || state.owner !== owner || [...state.leases.values()].some(lease => !lease.active)) return fail(contractError('LOCK_LOST', '锁上下文不可用。', false))
      if (!state.leases.get(nameFor(checked.value))?.active) return fail(contractError('PROJECT_MISMATCH', '写入作用域与持有的锁不匹配。', false))
      return {ok:true,value:undefined}
    },
  }
  async function withLock<T>(scope: IdScope, callback: (context:LockContext) => AsyncResult<T>, options: LockOptions = {}): AsyncResult<T> {
    if (!available() || !locks) return unavailable()
    const checked = validateScope(scope)
    if (!checked.ok) return checked
    if (options.timeoutMs !== undefined && (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)) return fail(contractError('VALIDATION_ERROR', '锁超时必须为正数。', false))
    const name = nameFor(checked.value)
    const parent = lookup(options.context)
    if (options.context && (!parent || parent.owner !== owner || [...parent.leases.values()].some(lease => !lease.active))) return fail(contractError('LOCK_LOST', '锁上下文不可用。', false))
    const operationId = options.operationId ?? parent?.operationId
    if (parent?.leases.get(name)?.active) {
      try {
        const result = await callback(options.context!)
        if ([...parent.leases.values()].some(item => !item.active)) return fail(contractError(operationId ? 'RECOVERY_REQUIRED' : 'LOCK_LOST', '锁上下文已失效；请核对已提交的数据。', false, {recoveryId:operationId}))
        return result
      }
      catch (cause) { return fail(contractError(operationId ? 'RECOVERY_REQUIRED' : 'VALIDATION_ERROR', '操作中断；请核对已提交的数据。', false, {cause, recoveryId:operationId})) }
    }
    // Only the documented global-directory -> project nesting order is permitted.
    if (parent && (checked.value.kind === 'global' || [...parent.leases.keys()].some(key => key !== GLOBAL_NAME))) return fail(contractError('VALIDATION_ERROR', '不允许按此顺序嵌套锁。', false))
    const abort = new AbortController()
    let timedOut = false
    let entered = false
    let lease: Lease | undefined
    const timer = options.timeoutMs === undefined ? undefined : setTimeout(() => { timedOut = true; abort.abort() }, options.timeoutMs)
    try {
      return await locks.request(name, {mode:'exclusive',signal:abort.signal}, async lock => {
        if (timer !== undefined) clearTimeout(timer)
        if (!lock || timedOut) return fail(contractError(timedOut ? 'LOCK_TIMEOUT' : 'LOCK_UNAVAILABLE', '无法取得写入锁。', true))
        if (!available() || (parent && [...parent.leases.values()].some(item => !item.active))) return fail(contractError('LOCK_LOST', '锁上下文已失效。', false))
        entered = true
        lease = {active:true}
        const context = Object.freeze({}) as LockContext
        contexts.set(context, {owner, operationId, leases:new Map([...(parent?.leases ?? []), [name, lease]])})
        try {
          const result = await callback(context)
          if ([...contexts.get(context)!.leases.values()].some(item => !item.active)) return fail(contractError(operationId ? 'RECOVERY_REQUIRED' : 'LOCK_LOST', '锁上下文已失效；请核对已提交的数据。', false, {recoveryId:operationId}))
          return result
        }
        catch (cause) { return fail(contractError(operationId ? 'RECOVERY_REQUIRED' : 'VALIDATION_ERROR', '操作中断；请核对已提交的数据。', false, {cause, recoveryId:operationId})) }
        finally { lease.active = false }
      })
    } catch (cause) {
      if (lease) lease.active = false
      if (timedOut && !entered) return fail(contractError('LOCK_TIMEOUT', '获取写入锁超时。', true, {cause}))
      if (!entered) return fail(contractError('LOCK_UNAVAILABLE', '无法取得写入锁。', true, {cause}))
      const recoveryId = operationId
      return fail(contractError(recoveryId ? 'RECOVERY_REQUIRED' : 'LOCK_LOST', '写入锁丢失或释放失败；已提交的数据需要核对。', false, {cause, recoveryId}))
    } finally { if (timer !== undefined) clearTimeout(timer) }
  }
  return {
    isWriteAvailable: available,
    guard,
    withProjectLock: (projectId, callback, options) => withLock({kind:'project',projectId}, callback, options),
    withGlobalDirectoryLock: (callback, options) => withLock({kind:'global'}, callback, options),
  }
}
