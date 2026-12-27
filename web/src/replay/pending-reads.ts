// Mỗi pane nhận một tín hiệu hủy riêng. Chỉ ngắt HTTP khi không còn pane nào chờ.
export class PendingReads<T> {
  private readonly reads = new Map<string, { controller: AbortController; promise: Promise<T>; users: number }>()

  read(key: string, signal: AbortSignal | undefined, load: (shared: AbortSignal) => Promise<T>): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    let pending = this.reads.get(key)
    if (!pending) {
      const controller = new AbortController()
      const promise = load(controller.signal).finally(() => {
        if (this.reads.get(key)?.controller === controller) this.reads.delete(key)
      })
      pending = { controller, promise, users: 0 }
      this.reads.set(key, pending)
    }
    const entry = pending
    entry.users++
    if (!signal) return entry.promise
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        if (--entry.users === 0 && this.reads.get(key) === entry) {
          this.reads.delete(key)
          entry.controller.abort()
        }
        reject(signal.reason)
      }
      signal.addEventListener('abort', abort, { once: true })
      entry.promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    })
  }
}
