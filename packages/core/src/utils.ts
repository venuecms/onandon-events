export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

type DetachScheduler = (promise: Promise<unknown>) => void

let scheduler: DetachScheduler | undefined

/**
 * Lets the host keep its instance alive until detached work settles — on a
 * runtime that suspends the moment the response is sent, detached refreshes
 * would otherwise freeze mid-flight. A throwing scheduler must not take the
 * caller down, so detach swallows it.
 */
export function setDetachScheduler(
  schedule: DetachScheduler | undefined,
): void {
  scheduler = schedule
}

// Lets an eagerly started promise go unawaited without an unhandled rejection;
// an await still sees the real rejection.
export function detach<T>(promise: Promise<T>): Promise<T> {
  void promise.catch(() => undefined)
  try {
    scheduler?.(promise)
  } catch (error) {
    console.error('[detach] scheduler failed', error)
  }
  return promise
}
