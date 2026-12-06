type WorkerErrorEvent =
  | 'production.batch.worker.error'
  | 'agent.worker.error'
  | 'workflow.worker.error'
  | 'storage.derivative-worker.error'
  | 'project.deletion.worker-error'
  | 'server.shutdown.worker-error'
  | 'sequence-frame.worker.error'

/** Existing worker stderr contract; messages, stacks and thrown payloads are omitted. */
export function logWorkerError(event: WorkerErrorEvent, error: unknown): void {
  console.error(JSON.stringify({event, errorType: error instanceof Error ? error.name : 'UnknownError'}))
}
