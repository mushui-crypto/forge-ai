import { contractError, fail, ok, type Result } from '../result/result.ts'
import { ID_NAMESPACES, type IdNamespace } from './id-types.ts'

export interface CandidateGenerator { candidate(q: {namespace: IdNamespace}): Result<string> }
export function createCandidateGenerator(cryptoSource: Pick<Crypto, 'randomUUID'> | null | undefined = globalThis.crypto): CandidateGenerator {
  return {
    candidate({ namespace }) {
      if (!ID_NAMESPACES.includes(namespace)) return fail(contractError('VALIDATION_ERROR', '无效的 ID 命名空间。', false))
      if (!cryptoSource || typeof cryptoSource.randomUUID !== 'function') return fail(contractError('ID_ALLOCATION_FAILED', '安全 UUID 不可用。', false))
      try {
        const uuid = cryptoSource.randomUUID()
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uuid)) return fail(contractError('ID_ALLOCATION_FAILED', 'UUID 格式无效。', false))
        return ok(namespace === 'material' ? uuid : `${namespace}-${uuid}`)
      } catch (cause) { return fail(contractError('ID_ALLOCATION_FAILED', '无法生成安全 UUID。', true, { cause })) }
    },
  }
}
