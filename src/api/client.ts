export type ApiMeta = { requestId: string }
export type ApiErrorBody = { code: string; message: string; retryable: boolean }
export type ApiEnvelope<T> = { data: T | null; error: ApiErrorBody | null; meta: ApiMeta }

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

  async function request<T>(method: string, path: `/api/v1/${string}`, body?: unknown, signal?: AbortSignal, requestKey?: string): Promise<T> {
      if (!path.startsWith('/api/v1/')) throw new TypeError('API paths must use the /api/v1 prefix.')
      const timeout = AbortSignal.timeout(timeoutMs)
      const combinedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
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
        if (signal?.aborted) throw error
        if (timeout.aborted) throw new ApiClientError({ code: 'REQUEST_TIMEOUT', message: 'The API request timed out.', status: 0, retryable: true })
        throw new ApiClientError({ code: 'NETWORK_ERROR', message: 'The API could not be reached.', status: 0, retryable: true })
      }

      let envelope: ApiEnvelope<T>
      try { envelope = await response.json() as ApiEnvelope<T> }
      catch { throw new ApiClientError({ code: 'INVALID_RESPONSE', message: 'The API returned an invalid response.', status: response.status, requestId: response.headers.get('x-request-id') }) }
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
  async function write<T>(method:string,path:`/api/v1/${string}`,body?:unknown):Promise<T>{
    const fingerprint=`${method}\n${path}\n${JSON.stringify(body??null)}`
    const active=inFlightWrites.get(fingerprint)
    if(active)return active as Promise<T>
    const requestKey=pendingWriteKeys.get(fingerprint)??(globalThis.crypto?.randomUUID?.()??`forge-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    pendingWriteKeys.set(fingerprint,requestKey)
    const attempt=(async()=>{
      try { const result=await request<T>(method,path,body,undefined,requestKey);pendingWriteKeys.delete(fingerprint);return result }
      catch(error){if(!(error instanceof ApiClientError&&(error.retryable||error.code==='INVALID_RESPONSE')))pendingWriteKeys.delete(fingerprint);throw error}
      finally{inFlightWrites.delete(fingerprint)}
    })()
    inFlightWrites.set(fingerprint,attempt)
    return attempt
  }
  return {
    get<T>(path: `/api/v1/${string}`, signal?: AbortSignal): Promise<T> { return request<T>('GET', path, undefined, signal) },
    post<T>(path: `/api/v1/${string}`, body?: unknown): Promise<T> { return write<T>('POST', path, body) },
    patch<T>(path: `/api/v1/${string}`, body: unknown): Promise<T> { return write<T>('PATCH', path, body) },
    delete<T>(path: `/api/v1/${string}`, body?: unknown): Promise<T> { return write<T>('DELETE', path, body) },
  }
}

export const apiClient = createApiClient()
