import { locationLabel } from '#/lib/display'
import type { ActivityKind } from './types'
import type { VenueEvent } from '#/lib/events/types'
import type { ActorProfile } from '#/lib/venues/types'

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

// A social entry's actor as prose: display name first, then @handle, then
// an anonymous fallback — never the raw DID, which reads as line noise in a
// sentence.
function actorName(
  actor: { profile: ActorProfile | null } | undefined,
): string {
  const profile = actor?.profile
  if (profile?.displayName) return profile.displayName
  if (profile?.handle) return `@${profile.handle}`
  return 'Someone'
}

// Frame 31 activity phrases. Added/updated items read as "<actor> added:"
// over a quoted event card (the event ref carries name/venue/date); the
// cancelled/sold-out phrases are complete sentences about the event itself.
// The actor for event-derived activity is the venue line — the publishing
// repo may be an aggregator, so the DID never substitutes for a name. For
// social kinds the actor is the RSVPing user, passed in resolved.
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
  actor?: { profile: ActorProfile | null },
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
    case 'going':
      return { headline: `${actorName(actor)} is going to:`, namesEvent: false }
    case 'interested':
      return {
        headline: `${actorName(actor)} is interested in:`,
        namesEvent: false,
      }
    case 'posted':
      return {
        headline: `${actorName(actor)} posted about:`,
        namesEvent: false,
      }
  }
}
