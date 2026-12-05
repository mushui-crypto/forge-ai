export class ModelSlots {
  private available: number
  private waiting = new Set<() => void>()

  constructor(limit: number) { this.available = limit }

  async run<T>(signal: AbortSignal, dispatch: () => Promise<T>): Promise<T> {
    signal.throwIfAborted()
    if (this.available) this.available--
    else await new Promise<void>((resolve, reject) => {
      const enter = () => {
        signal.removeEventListener('abort', cancel)
        resolve()
      }
      const cancel = () => {
        this.waiting.delete(enter)
        reject(signal.reason)
      }
      this.waiting.add(enter)
      signal.addEventListener('abort', cancel, {once:true})
    })
    try {
      signal.throwIfAborted()
      return await dispatch()
    } finally {
      const next = this.waiting.values().next().value
      if (next) {
        this.waiting.delete(next)
        next()
      } else this.available++
    }
  }
}
