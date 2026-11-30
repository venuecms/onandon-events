export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export async function withTimeout<T>(
  operation: Promise<T>,
  budgetMs: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timeout`)), budgetMs)
  })
  try {
    return await Promise.race([operation, timeout])
  } finally {
    clearTimeout(timer)
  }
}

// Lets an eagerly started promise go unawaited without an unhandled rejection;
// an await still sees the real rejection.
export function detach<T>(promise: Promise<T>): Promise<T> {
  void promise.catch(() => undefined)
  return promise
}

type KeepAliveScheduler = (promise: Promise<unknown>) => void

let keepAliveScheduler: KeepAliveScheduler | undefined

/** For hosts that suspend the instance once the response is sent (waitUntil). */
export function setKeepAliveScheduler(
  schedule: KeepAliveScheduler | undefined,
): void {
  keepAliveScheduler = schedule
}

// For work nothing will await: the host is asked to stay alive until it
// settles. The scheduler gets the swallowed promise — a failed refresh is
// not a failed request.
export function background<T>(promise: Promise<T>): Promise<T> {
  const swallowed = promise.catch(() => undefined)
  try {
    keepAliveScheduler?.(swallowed)
  } catch (error) {
    console.error('[background] scheduler failed', error)
  }
  return promise
}
