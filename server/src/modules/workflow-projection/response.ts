import type { ProjectRole } from '../authorization/policy.ts'

// Response-only DTOs. Never use these as repository records or execution inputs.
type RecordValue = Record<string, unknown>
const object = (value: unknown): RecordValue => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {}
const pick = (value: unknown, keys: readonly string[]): RecordValue => {
  const source = object(value)
  return Object.fromEntries(keys.filter(key => Object.hasOwn(source, key)).map(key => [key, source[key]]))
}
export const canReadWorkflowDetail = (role: ProjectRole) => role === 'owner' || role === 'editor'
const credentialKey = (key: string) => /(?:apikey|accesskey|secret|credential|authorization|password|passwd|privatekey|clientkey|cookie|bearer|accesstoken|refreshtoken|sessiontoken|authtoken|providertoken)|^(?:token|headers|auth)$/i.test(key.replace(/[^a-z0-9]/gi, ''))

/** Recursively remove credential containers, including values repeated elsewhere in the response. */
export function withoutCredentials(value: unknown): unknown {
  const secrets = new Set<string>()
  const collectValues = (item: unknown): void => {
    if (typeof item === 'string' && item.length) secrets.add(item)
    else if (Array.isArray(item)) item.forEach(collectValues)
    else if (item && typeof item === 'object') Object.values(item).forEach(collectValues)
  }
  const scan = (item: unknown): void => {
    if (Array.isArray(item)) item.forEach(scan)
    else if (item && typeof item === 'object') for (const [key, child] of Object.entries(item)) {
      if (credentialKey(key)) collectValues(child)
      else scan(child)
    }
  }
  scan(value)
  const clean = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(clean)
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).filter(([key]) => !credentialKey(key)).map(([key, child]) => [key, clean(child)]))
    if (typeof item === 'string') {
      let result = item
      for (const secret of secrets) if (result.includes(secret)) result = result.split(secret).join('[REDACTED]')
      return result.replace(/\bsk-[a-z0-9_-]{8,}/gi, '[REDACTED]').replace(/\b(?:Bearer|Basic)\s+[^\s"'<>]+/gi, '[REDACTED]').replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[REDACTED]').replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[REDACTED]@').replace(/([?&](?:api[_-]?key|token|secret|signature|credential)=)[^&#\s]+/gi, '$1[REDACTED]')
    }
    return item
  }
  return clean(value)
}

export type WorkflowDefinitionResponse = (RecordValue & {kind: 'summary'}) | (RecordValue & {kind: 'detail'})

export function definitionProjection(value: unknown, role: ProjectRole): WorkflowDefinitionResponse {
  const source = object(value)
  const identity = pick(source, ['id', 'projectId', 'revision', 'createdAt'])
  // Names are user-authored free text, with no safe-label contract. Do not expose them to summary readers.
  if (!canReadWorkflowDetail(role)) return { ...identity, kind: 'summary', name: 'Workflow' }
  const safe = object(withoutCredentials(source))
  return {
    ...identity, kind: 'detail', name: safe.name,
    ...(safe.schemaVersion === 2 ? {
      schemaVersion: 2,
      ...(Array.isArray(safe.workflowOutputs) ? {workflowOutputs:safe.workflowOutputs.map(output=>pick(output,['nodeId','portId','name']))} : {}),
    } : {}),
    nodes: Array.isArray(safe.nodes) ? safe.nodes.map(node => pick(node, ['id', 'type', 'name', 'parameters', 'nodeSchemaVersion', 'registryVersion', 'inputs', 'outputs', 'inputSettings'])) : [],
    edges: Array.isArray(safe.edges) ? safe.edges.map(edge => pick(edge, ['id', 'from', 'to', 'relationType'])) : [],
  }
}

const summaryKeys = ['id', 'projectId', 'taskId', 'taskRunId', 'runNumber', 'status', 'revision', 'createdAt', 'updatedAt', 'startedAt', 'completedAt', 'latestRunId', 'runIds', 'workflowExecutionIds', 'kind'] as const
export function relatedProjection(value: unknown, role: ProjectRole): unknown {
  if (canReadWorkflowDetail(role)) return withoutCredentials(value)
  if (Array.isArray(value)) return value.map(item => relatedProjection(item, role))
  const source = object(value)
  // Task detail envelope retains its shape, with no plan/context/Invocation payload.
  if (source.task) return { task: relatedProjection(source.task, role), plan: source.plan ? pick(source.plan, ['id', 'taskId', 'revision', 'status', 'createdAt']) : null, planDetail: null, runs: relatedProjection(source.runs ?? [], role) }
  return pick(source, summaryKeys)
}
