export class BusinessApiError extends Error {
  readonly status: number
  readonly code: string
  readonly retryable: boolean
  readonly retryAfterSeconds?:number
  constructor(status: number, code: string, message: string, retryable = false,retryAfterSeconds?:number) { super(message); this.status=status;this.code=code;this.retryable=retryable;this.retryAfterSeconds=retryAfterSeconds;this.name = 'BusinessApiError' }
}
