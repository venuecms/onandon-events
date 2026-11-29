import type { SessionUser } from '@onandon/events-contracts'

// Zero-width and bidi marks survive trim(), and a display name is whatever the PDS stores.
const VISIBLE = /[^\s\p{Cf}\p{Cc}\p{Zs}\p{M}]/u

export function accountDisplayName(user: SessionUser): string | null {
  const name = user.displayName?.trim()
  return name && VISIBLE.test(name) ? name : null
}

export function accountLabel(user: SessionUser): string {
  return accountDisplayName(user) ?? user.handle
}

/** Segmented by grapheme, so a multi-code-point cluster like a flag isn't cut in half. */
export function accountInitial(user: SessionUser): string {
  // The first cluster that paints: below sm this letter is the whole control.
  for (const cluster of graphemes(accountLabel(user))) {
    if (!VISIBLE.test(cluster)) continue
    // Uppercasing can grow a cluster ('ß' → 'SS'); the circle has room for one.
    return graphemes(cluster.toUpperCase()).next().value ?? cluster
  }
  return '?'
}

function* graphemes(source: string): Generator<string> {
  if (source === '') return
  if (typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    for (const { segment } of segmenter.segment(source)) yield segment
    return
  }
  yield* source
}
