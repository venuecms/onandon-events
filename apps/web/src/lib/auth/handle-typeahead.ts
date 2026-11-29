import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { PUBLIC_APPVIEW_URL } from '@onandon/events-core/config'
import { isDid } from '#/lib/url'
import { isObject } from '#/lib/utils'
import { parseActorProfile } from '#/lib/venues/profile'

// Queried straight from the browser: the endpoint is public, and the client
// can't read ATPROTO_APPVIEW_URL, so suggestions ignore an appview override.
export { PUBLIC_APPVIEW_URL }

export const TYPEAHEAD_LIMIT = 8

export const TYPEAHEAD_MIN_CHARS = 2

export const TYPEAHEAD_DEBOUNCE_MS = 200

export interface HandleSuggestion {
  did: string
  handle: string
  displayName?: string
  avatar?: string
}

// Strips the @ (and re-trims after it); a full DID returns null, since a name
// search on it would only mislead.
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

// Third-party body: anything malformed degrades to no suggestions, never a crash.
export function parseTypeaheadBody(body: unknown): HandleSuggestion[] {
  if (!isObject(body) || !Array.isArray(body.actors)) return []
  const suggestions: HandleSuggestion[] = []
  // The did is the React key, so duplicates must collapse.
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
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    retry: false,
    refetchOnWindowFocus: false,
  })
}
