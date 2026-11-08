import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { isObject } from '#/lib/utils'

// Handle autocomplete for the sign-in form (VEN-1068): as the viewer types,
// suggest matching accounts the way atmo.rsvp does, via the public appview's
// searchActorsTypeahead. Straight from the browser, not through a server fn
// — the endpoint is public and unauthenticated, and a per-keystroke round
// trip through our own server would only add latency and load for a body we
// would forward verbatim.
export const PUBLIC_APPVIEW_URL = 'https://public.api.bsky.app'

export const TYPEAHEAD_LIMIT = 8

// One keystroke under this and the list would be all noise; the appview
// matches display names too, so two characters already narrow usefully.
export const TYPEAHEAD_MIN_CHARS = 2

// Long enough to coalesce a typing burst into one request, short enough that
// the list still feels attached to the keystroke.
export const TYPEAHEAD_DEBOUNCE_MS = 250

export interface HandleSuggestion {
  did: string
  handle: string
  displayName?: string
  avatar?: string
}

// The term worth searching for, or null when there is nothing to ask: the
// viewer pastes handles with and without the leading @ (the input shows its
// own @ adornment), and a full DID identifies one account exactly, so a
// name search on it would only ever mislead.
export function normalizeHandleQuery(input: string): string | null {
  const query = input.trim().replace(/^@/, '')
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
// suggestions", never to a crashed sign-in form. `handle.invalid` is the
// appview's marker for an account whose handle no longer verifies — useless
// to sign in with, so it never reaches the list.
export function parseTypeaheadBody(body: unknown): HandleSuggestion[] {
  if (!isObject(body) || !Array.isArray(body.actors)) return []
  const suggestions: HandleSuggestion[] = []
  for (const raw of body.actors) {
    if (suggestions.length >= TYPEAHEAD_LIMIT) break
    if (!isObject(raw)) continue
    if (typeof raw.did !== 'string' || typeof raw.handle !== 'string') continue
    if (raw.handle === 'handle.invalid') continue
    const displayName =
      typeof raw.displayName === 'string' && raw.displayName.trim() !== ''
        ? raw.displayName
        : undefined
    const avatar = typeof raw.avatar === 'string' ? raw.avatar : undefined
    suggestions.push({ did: raw.did, handle: raw.handle, displayName, avatar })
  }
  return suggestions
}

// Injectable for tests; the browser default stands in everywhere else.
type TypeaheadFetch = (
  url: string,
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>

export async function fetchHandleSuggestions(
  query: string,
  fetchFn: TypeaheadFetch = (url) => globalThis.fetch(url),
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
