import type { IdScope } from '../identity/id-types.ts'
import type { AsyncResult } from '../result/result.ts'

declare const contextBrand: unique symbol
export type LockContext = { readonly [contextBrand]: true }
export type LockOptions = { context?: LockContext; timeoutMs?: number; operationId?: string }
export interface BrowserLocks {
  request<T>(name: string, options: {mode:'exclusive';signal:AbortSignal}, callback: (lock: Lock | null) => Promise<T>): Promise<T>
}
export interface WriteGuard {
  check(context: LockContext | undefined, scope: IdScope): import('../result/result.ts').Result<void>
}
export interface LockManager {
  isWriteAvailable(): boolean
  withProjectLock<T>(projectId: string, callback: (context:LockContext) => AsyncResult<T>, options?:LockOptions): AsyncResult<T>
  withGlobalDirectoryLock<T>(callback: (context:LockContext) => AsyncResult<T>, options?:LockOptions): AsyncResult<T>
  readonly guard: WriteGuard
}
