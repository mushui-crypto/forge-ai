import type { IdScope } from '../identity/id-types.ts'
import type { LockContext, WriteGuard } from '../concurrency/lock-types.ts'
import type { Result } from '../result/result.ts'

// Call immediately before every protected write; a prior check is not a durable lease.
export function requireWrite(guard: WriteGuard, context: LockContext | undefined, scope: IdScope): Result<void> {
  return guard.check(context, scope)
}
