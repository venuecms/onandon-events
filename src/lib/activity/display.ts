import { locationLabel } from '#/lib/display'
import type { ActivityKind } from './types'
import type { VenueEvent } from '#/lib/events/types'

// The bare venue name ("Fylkingen", not "Fylkingen, Stockholm") — the
// Frame 31 phrases read as prose, and the quoted event card underneath
// already carries the full venue line.
function venueName(event: VenueEvent): string | null {
  for (const l of event.locations) {
    const name = l.name?.trim()
    if (name) return name
  }
  return locationLabel(event.locations)
}

// Frame 31 activity phrases. Added/updated items read as "<actor> added:"
// over a quoted event card (the event ref carries name/venue/date); the
// cancelled/sold-out phrases are complete sentences about the event itself.
// The actor for event-derived activity is the venue line — the publishing
// repo may be an aggregator, so the DID never substitutes for a name.
// One function returns both the wording and whether it already names the
// event, so a new kind forces both decisions at a single site.
export type ActivityPhrase = {
  headline: string
  // True when the headline is a full sentence naming the event — the
  // quoted card below then skips its redundant venue line.
  namesEvent: boolean
}

export function activityPhrase(
  kind: ActivityKind,
  event: VenueEvent,
): ActivityPhrase {
  const venue = venueName(event)
  switch (kind) {
    case 'added':
      return {
        headline: `${venue ?? 'An organizer'} added:`,
        namesEvent: false,
      }
    case 'updated':
      return {
        headline: `${venue ?? 'An organizer'} updated:`,
        namesEvent: false,
      }
    case 'cancelled':
      return {
        headline: venue
          ? `${event.name} at ${venue} was cancelled.`
          : `${event.name} was cancelled.`,
        namesEvent: true,
      }
    case 'soldout':
      return {
        headline: venue
          ? `${event.name} at ${venue} is now sold out.`
          : `${event.name} is now sold out.`,
        namesEvent: true,
      }
  }
}
