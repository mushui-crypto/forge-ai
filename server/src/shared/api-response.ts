export type ApiMeta = { requestId: string }
export type ApiSuccess<T> = { data: T; error: null; meta: ApiMeta }
export type ApiFailure = { data: null; error: { code: string; message: string; retryable: boolean }; meta: ApiMeta }

export const apiSuccess = <T>(data: T, requestId: string): ApiSuccess<T> => ({ data, error: null, meta: { requestId } })
export const apiFailure = (code: string, message: string, requestId: string, retryable = false): ApiFailure => ({
  data: null,
  error: { code, message, retryable },
  meta: { requestId },
})
