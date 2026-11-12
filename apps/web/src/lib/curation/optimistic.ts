// The one optimistic-write shape every set-control shares: paint a
// component-local hope at once, move shared state only on confirmation. The
// hope clears when the write settles either way, so the control snaps to
// whatever shared state then says.
//
// It deliberately does NOT roll back into shared state. A failed submit has an
// *unknown* outcome — the write may have landed and the response been lost —
// so patching the click-time snapshot back would overwrite a newer truth, and
// for an RSVP would resurrect a null rkey whose next submit mints a duplicate.
// Leaving shared state alone means the next read repairs the control.
//
// `confirm` runs once, after the server answered, which is why callers hang
// invalidations and analytics off the `ok` result rather than the paint:
// refetching on hope would count failed writes and race a feed recompose
// against the write it is about.
//
// H defaults to the confirmed value's shape: a control whose confirmed state
// carries more than the label hopes only the part it renders, so nothing
// fabricated exists to be mistaken for a fact.
export async function hopefulWrite<T, H = T>(opts: {
  next: H
  // Component-local only — a setState for the hoped value, never a cache
  // write. Called with null when the write settles.
  paint: (hope: H | null) => void
  submit: () => Promise<T>
  // The post-confirmation commit into shared state (a cache patch, the
  // caller's controlled-state callback).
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
  // Outside the try: a throwing commit must not be reported as a failed
  // write — the record landed. It propagates to the caller's own guard.
  opts.confirm(value)
  return { ok: true, value }
}
