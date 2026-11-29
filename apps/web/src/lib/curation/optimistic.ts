// Paints a component-local hope at once and moves shared state only on
// confirmation. Never rolls back: a failed write's outcome is unknown, and
// restoring the click-time snapshot could overwrite newer truth.
export async function hopefulWrite<T, H = T>(opts: {
  next: H
  // Component-local only, never a cache write. Called with null when the write settles.
  paint: (hope: H | null) => void
  submit: () => Promise<T>
  confirm: (value: T) => void
}): Promise<{ ok: true; value: T } | { ok: false }> {
  opts.paint(opts.next)
  let value: T
  try {
    value = await opts.submit()
  } catch {
    return { ok: false }
  } finally {
    opts.paint(null)
  }
  // Outside the try: a throwing commit is not a failed write.
  opts.confirm(value)
  return { ok: true, value }
}
