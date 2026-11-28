import type { SessionUser } from '@onandon/events-contracts'

// A character that would actually paint: not whitespace, not a format or
// control code, and not a combining mark with no base to sit on. Zero-width
// and bidi marks survive trim(), and a display name is whatever the
// account's PDS says it is — handles can't contain them, which is why the
// handle is the fallback.
const VISIBLE = /[^\s\p{Cf}\p{Cc}\p{Zs}\p{M}]/u

/** The account's display name, or null when it has none worth showing. */
export function accountDisplayName(user: SessionUser): string | null {
  const name = user.displayName?.trim()
  return name && VISIBLE.test(name) ? name : null
}

/** What the account control shows for a viewer: display name, else handle. */
export function accountLabel(user: SessionUser): string {
  return accountDisplayName(user) ?? user.handle
}

/**
 * Single-character stand-in for a missing avatar image. Segmented by
 * grapheme, not code point: a flag or any other multi-code-point cluster
 * would otherwise be cut in half and render as a box. Falls back to code
 * points where Intl.Segmenter is missing (Firefox before 125), which is
 * still better than a lone surrogate.
 */
export function accountInitial(user: SessionUser): string {
  // The first cluster that paints, not the first cluster: below sm this
  // letter is the whole account control, and an empty circle is no control
  // at all.
  for (const cluster of graphemes(accountLabel(user))) {
    if (!VISIBLE.test(cluster)) continue
    // Re-segmented after folding: uppercasing can grow a cluster into two
    // letters ('ß' → 'SS'), and the circle has room for one.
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
