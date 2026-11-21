import {createLockManager} from '../../infrastructure/concurrency/lock-manager.ts'
import type {BrowserLocks} from '../../infrastructure/concurrency/lock-types.ts'
import {DatabaseManager} from '../../infrastructure/database/database.ts'
import {contractError,fail,ok,type AsyncResult} from '../../infrastructure/result/result.ts'
import type {MockAdapter,ServiceDependencies} from '../../services/shared.ts'
import type {ProviderAdapter} from '../../ai/tokenbox-adapter.ts'

/**
 * Compatibility runtime for the retired browser-only workspace.
 *
 * The product composition root mounts ServerModeWorkspace and never calls this
 * controller. It remains available to IndexedDB regression fixtures and to
 * readers that still need to open pre-Server Mode data without deleting it.
 * Keep changes here additive until those fixtures have a server-backed port.
 *
 * @deprecated Use the Server Mode API boundary for product code.
 */
export function createLocalRuntimeController(options: {factory?:IDBFactory; locks?:BrowserLocks|null; databaseName?:string; mockAdapter?:MockAdapter;providerAdapter?:ProviderAdapter;fault?:ServiceDependencies['fault']} = {}) {
 const browserLocks=options.locks === undefined ? (typeof navigator !== 'undefined' ? navigator.locks : undefined) : options.locks
 const locks=createLockManager({locks:browserLocks}),db=new DatabaseManager(locks.guard,options.factory,options.databaseName)
 let pending:ReturnType<typeof start>|undefined
 async function start(fresh:boolean) {
  if (!locks.isWriteAvailable()) return fail(contractError('READ_ONLY','浏览器不支持写锁，工作区处于只读模式。',false))
  const opened=await locks.withGlobalDirectoryLock(context=>fresh?db.initialize(context):db.open(context))
  if(!opened.ok)return opened
  const [{createServiceLayer},{createFacades}]=await Promise.all([import('../../services/index.ts'),import('../service-access/facades.ts')])
  const services=createServiceLayer({db,locks,browserLocks,fault:options.fault},options.mockAdapter,options.providerAdapter)
  const directory=await services.project.list()
  if(!directory.ok){db.close();return directory}
  return ok(createFacades(services,import.meta.env?.DEV===true))
 }
 function connect(fresh=false):ReturnType<typeof start>{
  if(!pending){pending=start(fresh).catch(()=>fail(contractError('STORAGE_UNAVAILABLE','初始化工作区失败，请重试。',true)));void pending.then(result=>{if(!result.ok)pending=undefined})}
  return pending
 }
 return {connectExisting:()=>connect(false),initializeFresh:()=>connect(true)}
}
/** @deprecated Compatibility alias for existing Local/IndexedDB fixtures. */
export const createRuntimeController=createLocalRuntimeController
export type AppAccess=Extract<Awaited<ReturnType<ReturnType<typeof createLocalRuntimeController>['connectExisting']>>,{ok:true}>['value']
/** @deprecated Product code should use Server Mode API clients. */
export const appRuntime=createLocalRuntimeController()
export type RuntimeResult=AsyncResult<AppAccess>
