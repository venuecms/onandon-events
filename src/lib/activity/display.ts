import type { ActivityKind } from './types'
import type { ActorProfile } from '#/lib/venues/types'

// An entry's actor as prose: display name first, then @handle, then an
// anonymous fallback — never the raw DID, which reads as line noise in a
// sentence.
function actorName(actor: { profile: ActorProfile | null }): string {
  const profile = actor.profile
  if (profile?.displayName) return profile.displayName
  if (profile?.handle) return `@${profile.handle}`
  return 'Someone'
}

// Frame 31 activity phrases: "<actor> is going to:" over a quoted event
// card (the card carries the event's name, venue and date). The actor is
// the RSVPing or posting user, passed in resolved.
export function activityPhrase(
  kind: ActivityKind,
  actor: { profile: ActorProfile | null },
): string {
  switch (kind) {
    case 'going':
      return `${actorName(actor)} is going to:`
    case 'interested':
      return `${actorName(actor)} is interested in:`
    case 'posted':
      return `${actorName(actor)} posted about:`
  }
}
