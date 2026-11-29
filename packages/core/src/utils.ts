export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

// Lets an eagerly started promise go unawaited without an unhandled rejection;
// an await still sees the real rejection.
export function detach<T>(promise: Promise<T>): Promise<T> {
  void promise.catch(() => undefined)
  return promise
}
