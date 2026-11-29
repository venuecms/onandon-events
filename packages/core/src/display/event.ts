import { locationLabel } from '../events/location.ts'
import type { CardEvent } from '../events/types.ts'

export type VenueLine = { label: string | null; verified: boolean }

/** `verified` only when the printed line is the publishing repo's own claimed name. */
export function venueLine(
  event: CardEvent,
  // undefined: no claimed venue page; null: claimed, under no name of its own.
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
 * The bare status, or null when the event is going ahead. An unknown status is
 * returned as-is rather than dropped.
 */
export function eventStatusSlug(status: string | undefined): string | null {
  if (!status) return null
  const note = status.split('#').pop()
  if (!note || note === 'scheduled') return null
  return note
}
