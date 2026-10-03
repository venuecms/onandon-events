import type { EventLocation, VenueEvent } from './types'

// Longest token prefix stored in the redis text index. Query tokens are
// truncated to the same length, which can only widen the candidate set; the
// in-memory `matchesQuery` pass trims the excess, so both stores agree.
export const MAX_PREFIX = 12

export function locationText(l: EventLocation): string[] {
  return [l.name, l.locality, l.region, l.country].filter((v): v is string =>
    Boolean(v),
  )
}

// Fold case and diacritics ("Malmö" → "malmo") and split on anything that is
// not a letter or digit, so queries typed without accents still match.
export function tokenize(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

// Every searchable token of an event: name, description, location fields,
// link names, tags, and artist names — the same haystack the old substring
// search used, tokenized.
export function eventTokens(e: VenueEvent): Set<string> {
  const parts = [
    e.name,
    e.description ?? '',
    ...e.locations.flatMap(locationText),
    ...e.uris.map((u) => u.name ?? u.uri),
    ...e.tags,
    ...(e.artists ?? []).map((a) => a.name),
  ]
  const out = new Set<string>()
  for (const part of parts) {
    for (const token of tokenize(part)) out.add(token)
  }
  return out
}

export function queryTokens(q: string): string[] {
  return [...new Set(tokenize(q))]
}

export function prefixesOf(token: string): string[] {
  const t = token.slice(0, MAX_PREFIX)
  const out: string[] = []
  for (let i = 1; i <= t.length; i++) out.push(t.slice(0, i))
  return out
}

// All prefix-index entries an event occupies in redis.
export function eventPrefixes(e: VenueEvent): Set<string> {
  const out = new Set<string>()
  for (const token of eventTokens(e)) {
    for (const p of prefixesOf(token)) out.add(p)
  }
  return out
}

// The single as-you-type predicate: every query token must be a prefix of
// some haystack token. Shared by event search and facet value matching so
// the pickers always agree with what the filter will match.
export function tokensMatchPrefixes(
  hay: Iterable<string>,
  qTokens: string[],
): boolean {
  if (!qTokens.length) return true
  return qTokens.every((qt) => {
    for (const ht of hay) {
      if (ht.startsWith(qt)) return true
    }
    return false
  })
}

// As-you-type semantics shared by both stores: "berl" matches Berlin;
// "rlin" does not.
export function matchesQuery(e: VenueEvent, q: string): boolean {
  const tokens = queryTokens(q)
  if (!tokens.length) return true
  return tokensMatchPrefixes(eventTokens(e), tokens)
}
