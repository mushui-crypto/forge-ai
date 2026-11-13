/** Shared production/test consumption loop. The runner owns claim, lease and dispatch. */
export function startWorkerLoop(
  runner: { readonly isStopped: boolean; runOnce(): Promise<boolean>; stop(): void; waitForIdle(): Promise<void> },
  options: { intervalMs?: number; onError: (error: unknown) => void },
) {
  const intervalMs = options.intervalMs ?? 500
  if (!Number.isInteger(intervalMs) || intervalMs < 10) throw new Error('Invalid worker polling interval.')
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let consecutiveErrors = 0
  const schedule = () => {
    if (stopped || runner.isStopped) return
    timer = setTimeout(() => {
      void runner.runOnce().then(() => { consecutiveErrors = 0 }).catch(error => {
        consecutiveErrors = Math.min(consecutiveErrors + 1, 10)
        options.onError(error)
      }).finally(schedule)
    }, Math.min(30_000, intervalMs * 2 ** consecutiveErrors))
    timer.unref()
  }
  schedule()
  return {
    async stop() {
      stopped = true
      if (timer) clearTimeout(timer)
      runner.stop()
      await runner.waitForIdle()
    },
  }
}
