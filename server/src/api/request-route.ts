// Request-local diagnostic metadata only; never pass URL values to this callback.
export type RecordRequestRoute = (template: string) => void
