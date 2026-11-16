export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

// Marks a promise as having an owner that may never await it, without
// swallowing anything, by hanging a no-op rejection handler off a side branch.
// The original promise is returned unchanged, so an await still sees the real
// rejection. Needed whenever work is started eagerly (to overlap round trips)
// but a sibling's failure — an early return, a throw before the gather — can
// leave it unawaited: its eventual rejection would otherwise surface as an
// unhandled rejection and, on the server, take the process down. The
// `void …catch` is load-bearing despite reading like dead code, which is why
// it has a name.
export function detach<T>(promise: Promise<T>): Promise<T> {
  void promise.catch(() => undefined)
  return promise
}
