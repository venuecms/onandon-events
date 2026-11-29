import type { FollowSuggestion } from '@onandon/events-contracts'

export const MAX_SUGGESTIONS = 6

/**
 * Headroom for the public read, which can't drop the viewer's follows before
 * the cap: the rail subtracts them afterwards and must still have rows to show.
 */
export const PUBLIC_SUGGESTION_POOL = 48

// Far above the rows shown: followed accounts come out before the rows are taken.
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

function scatter(value: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * Followed accounts come out before the limit applies. Unmeasured venues are
 * ordered by a `seed` hash, not randomness, so SSR, hydration and cached reads agree.
 */
export function rankFollowCandidates(
  candidates: readonly FollowCandidate[],
  followedDids: Iterable<string>,
  seed: string,
  limit: number,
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

// `kept` rows stay despite being followed: their own pill was just used.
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

export function suggestionLabel(suggestion: FollowSuggestion): string {
  return suggestion.label ?? `…${suggestion.did.slice(-6)}`
}
