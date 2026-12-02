import type { PersistedWorkflowDefinition } from '../infrastructure/repository/domain.ts'

export type ApiMeta = { requestId: string }
export type ApiErrorBody = { code: string; message: string; retryable: boolean }
export type ApiEnvelope<T> = { data: T | null; error: ApiErrorBody | null; meta: ApiMeta }

export type WorkflowTemplateGenrePreset = {
  id: string
  label: string
  description: string
  promptSuffix: string
  recommendedSize?: string
}

export type WorkflowTemplateSummary = {
  id: string
  scope: 'builtin' | 'user'
  name: string
  description: string
  category: string
  genrePresets: WorkflowTemplateGenrePreset[]
  nodeCount: number
  createdAt: string
  updatedAt: string
}

export type VisualAnchorKind = 'style' | 'character'

export type VisualAnchor = {
  id: string
  projectId: string
  kind: VisualAnchorKind
  name: string
  prompt?: string | null
  assetId?: string | null
  versionId?: string | null
  materialId?: string | null
  imageUrl?: string | null
  createdAt?: string
  updatedAt?: string
}

export type ProjectVisualAnchors = {
  styleAnchor: VisualAnchor | null
  characterAnchors: VisualAnchor[]
}

export type UpsertStyleAnchorBody = {
  name: string
  prompt?: string
  assetId?: string
  versionId?: string
  materialId?: string
  imageUrl?: string
}

export type CreateCharacterAnchorBody = {
  name: string
  prompt?: string
  assetId?: string
  versionId?: string
  materialId?: string
  imageUrl?: string
}

export class ApiClientError extends Error {
  readonly code: string
  readonly status: number
  readonly requestId: string | null
  readonly retryable: boolean

  constructor(input: { code: string; message: string; status: number; requestId?: string | null; retryable?: boolean }) {
    super(input.message)
    this.name = 'ApiClientError'
    this.code = input.code
    this.status = input.status
    this.requestId = input.requestId ?? null
    this.retryable = input.retryable ?? false
  }
}

export type ApiClientOptions = {
  baseUrl?: string
  timeoutMs?: number
  fetcher?: typeof fetch
}

function configuredBaseUrl(): string {
  return import.meta.env?.VITE_API_BASE_URL?.trim() || ''
}

export function createApiClient(options: ApiClientOptions = {}) {
  const baseUrl = (options.baseUrl ?? configuredBaseUrl()).replace(/\/$/, '')
  const timeoutMs = options.timeoutMs ?? 15_000
  const fetcher = options.fetcher ?? fetch
  const pendingWriteKeys = new Map<string, string>()
  const inFlightWrites = new Map<string, Promise<unknown>>()

  async function request<T>(method: string, path: `/api/v1/${string}`, body?: unknown, signal?: AbortSignal, requestKey?: string, requestTimeoutMs = timeoutMs): Promise<T> {
      if (!path.startsWith('/api/v1/')) throw new TypeError('API paths must use the /api/v1 prefix.')
      const timeout = AbortSignal.timeout(requestTimeoutMs)
      const combinedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
      function checkInterruption(error: unknown) {
        if (signal?.aborted) throw error
        if (timeout.aborted) throw new ApiClientError({ code: 'REQUEST_TIMEOUT', message: 'The API request timed out.', status: 0, retryable: true })
      }
      let response: Response
      try {
        const headers: Record<string, string> = { accept: 'application/json' }
        if (body !== undefined) headers['content-type'] = 'application/json'
        if (method !== 'GET') {
          const csrfRequired = !/^\/api\/v1\/auth\/(?:register|login)$/.test(path)
          if(csrfRequired){
          const csrf = document.cookie.split(';').map(item => item.trim()).find(item => item.startsWith('forge_csrf='))?.slice('forge_csrf='.length)
          if (!csrf) throw new ApiClientError({ code: 'CSRF', message: 'Refresh the session before retrying this action.', status: 403 })
          headers['x-csrf-token'] = decodeURIComponent(csrf)
          }
          headers['Idempotency-Key'] = requestKey ?? globalThis.crypto?.randomUUID?.() ?? `forge-${Date.now()}-${Math.random().toString(36).slice(2)}`
        }
        response = await fetcher(`${baseUrl}${path}`, {
          method,
          headers,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          credentials: 'same-origin',
          signal: combinedSignal,
        })
      } catch (error) {
        if (error instanceof ApiClientError) throw error
        checkInterruption(error)
        throw new ApiClientError({ code: 'NETWORK_ERROR', message: 'The API could not be reached.', status: 0, retryable: true })
      }

      let envelope: ApiEnvelope<T>
      try { envelope = await response.json() as ApiEnvelope<T> }
      catch (error) {
        // A write may have committed: keep its existing invalid-receipt recovery path.
        if (method === 'GET') checkInterruption(error)
        throw new ApiClientError({ code: 'INVALID_RESPONSE', message: 'The API returned an invalid response.', status: response.status, requestId: response.headers.get('x-request-id') })
      }
      if (!envelope || typeof envelope !== 'object' || !('data' in envelope) || !('error' in envelope) || !('meta' in envelope)) {
        throw new ApiClientError({ code: 'INVALID_RESPONSE', message: 'The API returned an invalid response.', status: response.status, requestId: response.headers.get('x-request-id') })
      }
      if (!response.ok || envelope.error) {
        const error = envelope.error
        throw new ApiClientError({
          code: error?.code || 'HTTP_ERROR',
          message: error?.message || 'The API request failed.',
          status: response.status,
          requestId: envelope.meta?.requestId || response.headers.get('x-request-id'),
          retryable: error?.retryable,
        })
      }
      if (envelope.data === undefined) {
        throw new ApiClientError({ code: 'INVALID_RESPONSE', message: 'The API response did not include data.', status: response.status, requestId: envelope.meta?.requestId })
      }
      return envelope.data as T
  }
  async function write<T>(method:string,path:`/api/v1/${string}`,body?:unknown,stableKey?:string, requestTimeoutMs?:number):Promise<T>{
    const fingerprint=`${stableKey??''}\n${method}\n${path}\n${JSON.stringify(body??null)}`
    const active=inFlightWrites.get(fingerprint)
    if(active)return active as Promise<T>
    const requestKey=stableKey??pendingWriteKeys.get(fingerprint)??(globalThis.crypto?.randomUUID?.()??`forge-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    pendingWriteKeys.set(fingerprint,requestKey)
    const attempt=(async()=>{
      try { const result=await request<T>(method,path,body,undefined,requestKey,requestTimeoutMs);pendingWriteKeys.delete(fingerprint);return result }
      catch(error){if(!(error instanceof ApiClientError&&(error.retryable||error.code==='INVALID_RESPONSE')))pendingWriteKeys.delete(fingerprint);throw error}
      finally{inFlightWrites.delete(fingerprint)}
    })()
    inFlightWrites.set(fingerprint,attempt)
    return attempt
  }
  return {
    async download(path: `/api/v1/${string}`, signal?: AbortSignal, mediaType = 'text/plain', options?: {timeoutMs:number}): Promise<{blob: Blob; fileName: string; simulation: boolean}> {
      const deadline = AbortSignal.timeout(options?.timeoutMs ?? timeoutMs)
      const response = await fetcher(`${baseUrl}${path}`, {credentials:'same-origin', signal:signal ? AbortSignal.any([signal, deadline]) : deadline})
      if(!response.ok){
        const envelope = await response.json().catch(()=>null) as ApiEnvelope<unknown>|null
        throw new ApiClientError({code:envelope?.error?.code??'DOWNLOAD_FAILED',message:envelope?.error?.message??'文件下载失败，请重试。',status:response.status,retryable:envelope?.error?.retryable})
      }
      if(response.headers.get('content-type')?.split(';')[0] !== mediaType)throw new ApiClientError({code:'INVALID_RESPONSE',message:'文件响应格式错误。',status:response.status})
      const encoded=response.headers.get('content-disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
      return {blob:await response.blob(),fileName:encoded?decodeURIComponent(encoded):'text.txt',simulation:response.headers.get('x-forge-simulation')==='true'}
    },
    get<T>(path: `/api/v1/${string}`, signal?: AbortSignal, options?: {timeoutMs:number}): Promise<T> { return request<T>('GET', path, undefined, signal, undefined, options?.timeoutMs) },
    post<T>(path: `/api/v1/${string}`, body?: unknown, key?: string, options?: {timeoutMs:number}): Promise<T> { return write<T>('POST', path, body, key, options?.timeoutMs) },
    patch<T>(path: `/api/v1/${string}`, body: unknown, key?: string): Promise<T> { return write<T>('PATCH', path, body, key) },
    delete<T>(path: `/api/v1/${string}`, body?: unknown): Promise<T> { return write<T>('DELETE', path, body) },
    listWorkflowTemplates(signal?: AbortSignal): Promise<{ items: WorkflowTemplateSummary[] }> {
      return request<{ items: WorkflowTemplateSummary[] }>('GET', '/api/v1/workflow-templates', undefined, signal)
    },
    saveWorkflowTemplate(
      projectId: string,
      body: { definitionId: string; name?: string; description?: string },
    ): Promise<{ template: WorkflowTemplateSummary }> {
      return write<{ template: WorkflowTemplateSummary }>(
        'POST',
        `/api/v1/projects/${encodeURIComponent(projectId)}/workflow-templates`,
        body,
      )
    },
    useWorkflowTemplate(
      projectId: string,
      templateId: string,
      body?: { name?: string; genrePresetId?: string },
    ): Promise<{ definition: PersistedWorkflowDefinition }> {
      return write<{ definition: PersistedWorkflowDefinition }>(
        'POST',
        `/api/v1/projects/${encodeURIComponent(projectId)}/workflow-templates/${encodeURIComponent(templateId)}/use`,
        body ?? {},
      )
    },
    deleteWorkflowTemplate(templateId: string): Promise<{ deleted: true }> {
      return write<{ deleted: true }>(
        'DELETE',
        `/api/v1/workflow-templates/${encodeURIComponent(templateId)}`,
      )
    },
    getProjectVisualAnchors(
      projectId: string,
      signal?: AbortSignal,
    ): Promise<ProjectVisualAnchors> {
      return request<ProjectVisualAnchors>(
        'GET',
        `/api/v1/projects/${encodeURIComponent(projectId)}/visual-anchors`,
        undefined,
        signal,
      )
    },
    setProjectStyleAnchor(
      projectId: string,
      body: UpsertStyleAnchorBody,
    ): Promise<{ anchor: VisualAnchor }> {
      return write<{ anchor: VisualAnchor }>(
        'PUT',
        `/api/v1/projects/${encodeURIComponent(projectId)}/visual-anchors/style`,
        body,
      )
    },
    createProjectCharacterAnchor(
      projectId: string,
      body: CreateCharacterAnchorBody,
    ): Promise<{ anchor: VisualAnchor }> {
      return write<{ anchor: VisualAnchor }>(
        'POST',
        `/api/v1/projects/${encodeURIComponent(projectId)}/visual-anchors/characters`,
        body,
      )
    },
    deleteProjectVisualAnchor(
      projectId: string,
      anchorId: string,
    ): Promise<{ deleted: true }> {
      return write<{ deleted: true }>(
        'DELETE',
        `/api/v1/projects/${encodeURIComponent(projectId)}/visual-anchors/${encodeURIComponent(anchorId)}`,
      )
    },
  }
}

export const apiClient = createApiClient()
