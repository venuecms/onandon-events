// The one optimistic-write shape every set-control shares (VEN-1047): paint
// the hoped-for value at once, reconcile to whatever the server confirms, and
// roll back to the prior value when the write fails. Before this, every
// toggle waited for the PDS round trip before moving — a deliberate choice
// once, but the selection a viewer just made staying inert for a second
// reads as a dead control, and the failure case the wait protected against
// is covered by the rollback plus each control's own error line.
//
// `apply` must be a pure paint (a cache patch or a state setter): anything
// that must only happen for a *confirmed* write — invalidations, analytics —
// belongs after this resolves `ok`.
export async function optimisticWrite<T>(opts: {
  current: T
  next: T
  apply: (value: T) => void
  submit: () => Promise<T>
}): Promise<{ ok: true; value: T } | { ok: false }> {
  opts.apply(opts.next)
  try {
    const value = await opts.submit()
    opts.apply(value)
    return { ok: true, value }
  } catch {
    try {
      opts.apply(opts.current)
    } catch {
      // A rollback paint that itself throws has nowhere better to go than
      // the failure verdict already being returned.
    }
    return { ok: false }
  }
}
