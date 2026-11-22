import { locationLabel } from '../events/location.ts'
import type { CardEvent } from '../events/types.ts'

// The parts of an event's line that are a decision rather than a translation:
// which name a venue is printed under, and whether its status is worth saying.
// apps/web renders these into its frames and core's RSS feed into its items,
// and a feed item naming a different venue than the card for the same event
// would be the two drifting.

export type VenueLine = { label: string | null; verified: boolean }

/**
 * `verified` may only appear when the printed line *is* the publishing repo's own
 * claimed name, since the tick vouches for the publisher. The sidecar name leads
 * because a VenueCMS site with no atproto account publishes through the shared
 * venuecms.com identity.
 */
export function venueLine(
  event: CardEvent,
  // undefined when the publisher has claimed no venue page; null when it has,
  // under no name of its own.
  claimedName?: string | null,
): VenueLine {
  const sidecar = event.venueName ?? null
  const label = sidecar ?? claimedName ?? locationLabel(event.locations)
  return {
    label,
    verified: typeof claimedName === 'string' && label === claimedName,
  }
}

/**
 * The bare status an event carries, or null when it is simply going ahead.
 *
 * The one place the lexicon's `…#cancelled` shape is unwrapped, so the
 * translated note apps/web prints and the English one the RSS feed prints
 * cannot disagree about which events have a status at all. A status this
 * build has never heard of is returned as it came: naming it is worth more to
 * a reader than silence.
 */
export function eventStatusSlug(status: string | undefined): string | null {
  if (!status) return null
  const note = status.split('#').pop()
  if (!note || note === 'scheduled') return null
  return note
}
