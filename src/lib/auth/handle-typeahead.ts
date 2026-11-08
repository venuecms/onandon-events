import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { cleanStr } from '#/lib/events/parse'
import { safeHref } from '#/lib/url'
import { isObject } from '#/lib/utils'

// Handle autocomplete for the sign-in form (VEN-1068): as the viewer types,
// suggest matching accounts the way atmo.rsvp does, via the public appview's
// searchActorsTypeahead. Straight from the browser, not through a server fn
// — the endpoint is public and unauthenticated, and a per-keystroke round
// trip through our own server would only add latency and load for a body we
// would forward verbatim.
//
// Two costs of that choice, named rather than implied. The host is a second
// copy of DEFAULT_APPVIEW's fallback: that constant lives in a server-only
// module and reads ATPROTO_APPVIEW_URL, which no client bundle can, so a
// deploy rerouted to another appview keeps its *suggestions* coming from
// Bluesky's public index while resolution follows the override — acceptable
// while the override is unused, and the reason this constant must not grow
// more callers. And the viewer's typed prefix goes to Bluesky's appview with
// their IP, before they have chosen a host — the same thing every AT Proto
// client-side typeahead (atmo.rsvp included) sends, and strictly less than
// the resolution that follows on submit, but a server proxy is the move if
// that posture ever tightens.
export const PUBLIC_APPVIEW_URL = 'https://public.api.bsky.app'

export const TYPEAHEAD_LIMIT = 8

// One keystroke under this and the list would be all noise; the appview
// matches display names too, so two characters already narrow usefully.
export const TYPEAHEAD_MIN_CHARS = 2

// The same trailing-edge window as the app's other search-as-you-type
// controls (facet-combobox, city-filter), so the sign-in box doesn't feel
// slower than the feed's pickers for no stated reason.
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

export function typeaheadUrl(query: string): string {
  const params = new URLSearchParams({
    q: query,
    limit: String(TYPEAHEAD_LIMIT),
  })
  return `${PUBLIC_APPVIEW_URL}/xrpc/app.bsky.actor.searchActorsTypeahead?${params}`
}

// Tolerant of the body shape rather than trusting it: this is a third-party
// endpoint, and a malformed or empty answer must degrade to "no
// suggestions", never to a crashed sign-in form. Field rules are the ones
// parseActorProfile already applies to every other actor payload —
// `handle.invalid` is the appview's marker for an account whose handle no
// longer verifies (useless to sign in with), and the avatar goes through
// safeHref because it is rendered as an <img src>, the same gate every other
// untrusted URL gets.
export function parseTypeaheadBody(body: unknown): HandleSuggestion[] {
  if (!isObject(body) || !Array.isArray(body.actors)) return []
  const suggestions: HandleSuggestion[] = []
  for (const raw of body.actors) {
    if (suggestions.length >= TYPEAHEAD_LIMIT) break
    if (!isObject(raw)) continue
    if (typeof raw.did !== 'string') continue
    const handle = cleanStr(raw.handle)
    if (!handle || handle === 'handle.invalid') continue
    suggestions.push({
      did: raw.did,
      handle,
      displayName: cleanStr(raw.displayName),
      avatar: safeHref(cleanStr(raw.avatar)),
    })
  }
  return suggestions
}

// Required, not defaulted: the one production caller binds react-query's
// abort signal into it, and a convenient signal-less default would hand the
// next caller uncancellable requests.
type TypeaheadFetch = (
  url: string,
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>

export async function fetchHandleSuggestions(
  query: string,
  fetchFn: TypeaheadFetch,
): Promise<HandleSuggestion[]> {
  const res = await fetchFn(typeaheadUrl(query))
  if (!res.ok) {
    throw new Error(`searchActorsTypeahead failed with status ${res.status}`)
  }
  return parseTypeaheadBody(await res.json())
}

export function handleTypeaheadQuery(input: string) {
  const query = normalizeHandleQuery(input)
  return queryOptions({
    queryKey: ['handle-typeahead', query ?? ''] as const,
    queryFn: ({ signal }) =>
      fetchHandleSuggestions(query ?? '', (url) =>
        globalThis.fetch(url, { signal }),
      ),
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
