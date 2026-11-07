// The one optimistic-write shape every set-control shares (VEN-1047): paint
// a component-local hope at once, and move shared state only on the server's
// confirmation. The hope is handed to `paint` and cleared (null) when the
// write settles either way, so the control snaps to whatever the shared
// state then says — the confirmed value on success, the untouched previous
// state on failure.
//
// What this deliberately does NOT do is write a rollback into shared state.
// A failed submit has an *unknown* outcome (the write may have landed and
// the response been lost), so the click-time snapshot is not a fact this
// code can assert: patching it back would overwrite a newer truth a refetch
// already landed, and for an RSVP would resurrect a null rkey whose next
// submit mints a duplicate record (VEN-845). Leaving shared state alone
// means whatever read lands next — remount, staleTime-0 refetch — is what
// repairs the control.
//
// `confirm` runs exactly once, after the server answered, which is also why
// callers hang their invalidations and analytics off the `ok` result rather
// than the paint: counting or refetching on hope would count failed writes
// and race a feed recompose against the write it is about (the in-feed
// follow pill's callers invalidate For You inside their change callback).
// H is the hope's own shape, defaulting to the confirmed value's: a control
// whose confirmed state carries more than the label (the RSVP selection's
// rkey) hopes only the part it renders, so nothing fabricated ever exists to
// be mistaken for a fact.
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
