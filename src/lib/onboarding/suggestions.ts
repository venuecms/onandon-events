import type { OnboardingPayload } from './functions'
import type { StarterPackVenue } from './packs'

// The discovery rail's Follow Suggestions (VEN-1032): the Riso-Style frames
// put a short list of venues to follow in a right-hand column of For You.
//
// Composed out of the onboarding payload rather than from a read of its own.
// That payload already resolves the starter packs against the live index —
// publishers ranked by how many matching events they have — which is the
// same question "who should I follow" asks, and the rail is a secondary
// column on a page that must not grow a second expensive read for it.

// Enough rows to be a choice, few enough that the rail does not outrun the
// panel beside it. The frames draw six.
export const MAX_SUGGESTIONS = 6

/**
 * One suggestion row. `label` is null when nothing but the DID identifies
 * the publisher, which the rail renders as a shortened DID rather than
 * dropping — a venue with no resolvable name is still followable, and
 * silently hiding it would make the rail shorter for no reason the viewer
 * can see.
 */
export type FollowSuggestion = {
  did: string
  label: string | null
  eventCount: number
  claimed: boolean
}

/**
 * Venues to suggest, best first, excluding anyone the viewer already
 * follows.
 *
 * Interleaved across packs rather than concatenated: the packs are ordered
 * most-active first and each is already sorted by event count, so taking
 * them in order fills every row from "Most active organizers" and the rail
 * becomes a second copy of the busiest publishers. One from each pack in
 * turn gives a rail that spans themes, which is what a suggestion list is
 * for.
 *
 * Deduped across packs, because they overlap by construction — the busiest
 * publishers also dominate the themed packs.
 */
export function followSuggestions(
  packs: OnboardingPayload['packs'],
  followedDids: Iterable<string>,
  limit: number = MAX_SUGGESTIONS,
): FollowSuggestion[] {
  const skip = new Set(followedDids)
  const out: FollowSuggestion[] = []
  const seen = new Set<string>()
  const depth = Math.max(0, ...packs.map((p) => p.venues.length))
  for (let rank = 0; rank < depth && out.length < limit; rank += 1) {
    for (const pack of packs) {
      if (out.length >= limit) break
      // `.at`, not `[rank]`: without noUncheckedIndexedAccess an index
      // read is typed as present, so the guard below would be dead code the
      // linter is right to object to — and the packs really are ragged.
      const venue: StarterPackVenue | undefined = pack.venues.at(rank)
      if (!venue) continue
      if (skip.has(venue.did) || seen.has(venue.did)) continue
      seen.add(venue.did)
      out.push({
        did: venue.did,
        label: venue.label,
        eventCount: venue.eventCount,
        claimed: venue.claimed,
      })
    }
  }
  return out
}

/**
 * How a venue with no resolvable name is named in the rail.
 *
 * The tail of the DID rather than the whole thing: a `did:plc:` identifier
 * is 32 characters of base32 that no viewer reads, and the rail's rows are
 * 260px wide. The prefix is what every DID shares, so the tail is the part
 * that distinguishes one row from another.
 */
export function suggestionLabel(suggestion: FollowSuggestion): string {
  return suggestion.label ?? `…${suggestion.did.slice(-6)}`
}
