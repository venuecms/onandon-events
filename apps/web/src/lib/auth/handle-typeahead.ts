import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { PUBLIC_APPVIEW_URL } from '@onandon-events/core/config'
import { isDid } from '#/lib/url'
import { isObject } from '#/lib/utils'
import { parseActorProfile } from '#/lib/venues/profile'

// Handle autocomplete for the sign-in form (VEN-1068): as the viewer types,
// suggest matching accounts the way atmo.rsvp does, via the public appview's
// searchActorsTypeahead. Straight from the browser, not through a server fn
// — the endpoint is public and unauthenticated, and a per-keystroke round
// trip through our own server would only add latency and load for a body we
// would forward verbatim.
//
// Two costs of that choice, named rather than implied. The client bundle
// cannot read ATPROTO_APPVIEW_URL, so a deploy rerouted to another appview
// (core's `appviewUrl`, which falls back to this same constant) keeps its
// *suggestions* coming from Bluesky's public index while resolution follows
// the override — acceptable while the override is unused; the VITE_* pattern
// is the mechanism if the client ever has to follow it. And the viewer's
// typed prefix goes to Bluesky's appview with their IP, before they have
// chosen a host — the same thing every AT Proto client-side typeahead
// (atmo.rsvp included) sends, and strictly less than the resolution that
// follows on submit, but a server proxy is the move if that posture ever
// tightens.
export { PUBLIC_APPVIEW_URL }

export const TYPEAHEAD_LIMIT = 8

// One keystroke under this and the list would be all noise; the appview
// matches display names too, so two characters already narrow usefully.
export const TYPEAHEAD_MIN_CHARS = 2

// The same trailing-edge window as the app's other search-as-you-type
// controls (city-filter), so the sign-in box doesn't feel slower than the
// rest of the app's lookups for no stated reason.
export const TYPEAHEAD_DEBOUNCE_MS = 200

export interface HandleSuggestion {
  did: string
  handle: string
  displayName?: string
  avatar?: string
}

// The term worth searching for, or null when there is nothing to ask: the
// viewer pastes handles with and without the leading @ (the input shows its
// own @ adornment), and a full DID identifies one account exactly, so a
// name search on it would only ever mislead. Trimmed again after the @ comes
// off — mobile keyboards autocorrect a space in after punctuation, and a
// leading space in `q` matches nothing.
export function normalizeHandleQuery(input: string): string | null {
  const query = input.trim().replace(/^@/, '').trim()
  if (query.length < TYPEAHEAD_MIN_CHARS) return null
  if (query.startsWith('did:')) return null
  return query
}

function typeaheadUrl(query: string): string {
  const params = new URLSearchParams({
    q: query,
    limit: String(TYPEAHEAD_LIMIT),
  })
  return `${PUBLIC_APPVIEW_URL}/xrpc/app.bsky.actor.searchActorsTypeahead?${params}`
}

// Tolerant of the body shape rather than trusting it: this is a third-party
// endpoint, and a malformed or empty answer must degrade to "no
// suggestions", never to a crashed sign-in form. Per-actor field rules come
// from parseActorProfile — the one owner of how an appview actor is
// re-validated (the `handle.invalid` sentinel, blank-name trimming, the
// safeHref gate on an avatar headed for an <img src>). Only the did and the
// handle requirement are this module's own: a row the viewer cannot sign in
// with is not a suggestion.
export function parseTypeaheadBody(body: unknown): HandleSuggestion[] {
  if (!isObject(body) || !Array.isArray(body.actors)) return []
  const suggestions: HandleSuggestion[] = []
  // The did is each row's React key, so a malformed body repeating one (or
  // minting a non-DID) must collapse to a single row, not undefined
  // reconciliation.
  const seen = new Set<string>()
  for (const raw of body.actors) {
    if (suggestions.length >= TYPEAHEAD_LIMIT) break
    if (!isObject(raw) || typeof raw.did !== 'string' || !isDid(raw.did)) {
      continue
    }
    if (seen.has(raw.did)) continue
    const profile = parseActorProfile(raw)
    if (!profile?.handle) continue
    seen.add(raw.did)
    suggestions.push({
      did: raw.did,
      handle: profile.handle,
      displayName: profile.displayName,
      avatar: profile.avatar,
    })
  }
  return suggestions
}

export async function fetchHandleSuggestions(
  query: string,
  signal?: AbortSignal,
): Promise<HandleSuggestion[]> {
  const res = await fetch(typeaheadUrl(query), { signal })
  if (!res.ok) {
    throw new Error(`searchActorsTypeahead failed with status ${res.status}`)
  }
  return parseTypeaheadBody(await res.json())
}

export function handleTypeaheadQuery(input: string) {
  const query = normalizeHandleQuery(input)
  return queryOptions({
    queryKey: ['handle-typeahead', query ?? ''] as const,
    queryFn: ({ signal }) => fetchHandleSuggestions(query ?? '', signal),
    enabled: query !== null,
    // Prefixes repeat as the viewer types and backspaces; within one sign-in
    // attempt the answers don't move.
    staleTime: 60_000,
    // The previous list stays up while the next term resolves, so the
    // dropdown doesn't blink empty between keystrokes.
    placeholderData: keepPreviousData,
    // The next keystroke is the retry.
    retry: false,
    refetchOnWindowFocus: false,
  })
}
