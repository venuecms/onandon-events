import type { FollowSuggestion } from '@onandon/events-contracts'
// The discovery rail's Follow Suggestions (VEN-1032): accounts holding a venue
// sidecar (com.venuecms.event.extras), nearest first, never one the viewer
// follows. With no region for the viewer it is a varied set of the same accounts.

// Enough rows to be a choice, few enough that the rail does not outrun the
// panel beside it. The frames draw six.
export const MAX_SUGGESTIONS = 6

// How many rows a viewer-scoped read sends. More than the rail shows, so that a
// follow the read didn't know of — the feed payload's copy running ahead of it,
// an onboarding pass on /welcome — brings in the next row instead of shortening
// the list.
export const SUGGESTION_POOL = 24

/**
 * How many rows the *public* read sends.
 *
 * That read ranks for nobody, so it cannot take the viewer's follows out before
 * the cap the way a viewer-scoped one does — the rail subtracts them from the
 * rows it was sent (`visibleSuggestions`). This is the headroom that keeps the
 * rail full for someone who already follows much of what it would offer: every
 * venue the welcome screen's starter packs could have had them follow, plus the
 * rows the rail draws. Below that, a thorough onboarding pass empties the rail
 * it is supposed to fill.
 */
export const PUBLIC_SUGGESTION_POOL = 48

// Upper bound on the ranked list one read holds. Far above the rows shown, because
// followed accounts come out of this list before the rows are taken.
export const FOLLOW_CANDIDATE_CAP = 500

/**
 * One venue account as the store knows it. `km` is the distance from the viewer's
 * region to its nearest event, null with no region or no located event.
 */
export type FollowCandidate = {
  did: string
  km: number | null
  city: string | null
}

export type {
  FollowSuggestion,
  FollowSuggestionsData,
} from '@onandon/events-contracts'

// FNV-1a. Only has to scatter DIDs evenly and give the same answer every time.
function scatter(value: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * The accounts to offer, best first. Followed accounts come out before the limit
 * applies, so they never cost a row.
 *
 * Measured venues go nearest first. The rest follow in an order scattered by
 * `seed`, the viewer's DID, which is what "various" means with no region: not the
 * same busiest accounts for everyone, and no clock or randomness, so it stays the
 * same across a server render, hydration and every read in the cache window.
 */
export function rankFollowCandidates(
  candidates: readonly FollowCandidate[],
  followedDids: Iterable<string>,
  seed: string,
  limit: number = SUGGESTION_POOL,
): FollowCandidate[] {
  const skip = new Set(followedDids)
  const measured: FollowCandidate[] = []
  const unmeasured: { candidate: FollowCandidate; rank: number }[] = []
  for (const candidate of candidates) {
    if (skip.has(candidate.did)) continue
    if (candidate.km === null) {
      unmeasured.push({
        candidate,
        rank: scatter(`${seed}:${candidate.did}`),
      })
    } else {
      measured.push(candidate)
    }
  }
  measured.sort(
    (a, b) => (a.km as number) - (b.km as number) || compareDid(a, b),
  )
  unmeasured.sort(
    (a, b) => a.rank - b.rank || compareDid(a.candidate, b.candidate),
  )
  return [...measured, ...unmeasured.map((u) => u.candidate)].slice(0, limit)
}

function compareDid(a: { did: string }, b: { did: string }): number {
  return a.did < b.did ? -1 : a.did > b.did ? 1 : 0
}

// The rows the rail paints: what the read sent, less what the viewer follows.
// `kept` are the rows that stay anyway, because their own pill was just used.
export function visibleSuggestions(
  suggestions: readonly FollowSuggestion[],
  followedDids: ReadonlySet<string>,
  kept: ReadonlySet<string>,
  limit: number = MAX_SUGGESTIONS,
): FollowSuggestion[] {
  return suggestions
    .filter((s) => kept.has(s.did) || !followedDids.has(s.did))
    .slice(0, limit)
}

/**
 * How a venue with no resolvable name is named in the rail.
 *
 * The tail of the DID rather than the whole thing: a `did:plc:` identifier
 * is 32 characters of base32 that no viewer reads, and the rail's rows have
 * little room for a name. The prefix is what every DID shares, so the tail is the part
 * that distinguishes one row from another.
 */
export function suggestionLabel(suggestion: FollowSuggestion): string {
  return suggestion.label ?? `…${suggestion.did.slice(-6)}`
}
