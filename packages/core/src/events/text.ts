import type { EventLocation, VenueEvent } from './types.ts'

export function locationText(l: EventLocation): string[] {
  return [l.name, l.locality, l.region, l.country].filter((v): v is string =>
    Boolean(v),
  )
}

// Folds case and diacritics ("Malmö" → "malmo") so unaccented queries still match.
export function tokenize(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

export function eventTokens(e: VenueEvent): Set<string> {
  // Description last: the Postgres haystack truncates at RECORD_TEXT_MAX, so
  // the trailing prose is what an oversized record loses.
  return tokensOf([
    e.name,
    e.venueName ?? '',
    ...e.locations.flatMap(locationText),
    ...e.uris.map((u) => u.name ?? u.uri),
    ...e.tags,
    ...(e.artists ?? []).map((a) => a.name),
    e.description ?? '',
  ])
}

// Every tokenize-and-dedupe pass must run through here, or the SQL haystack
// and the facet pickers disagree on what a token is.
export function tokensOf(parts: string[]): Set<string> {
  const out = new Set<string>()
  for (const part of parts) {
    for (const token of tokenize(part)) out.add(token)
  }
  return out
}

export function queryTokens(q: string): string[] {
  return [...new Set(tokenize(q))]
}

// Takes `unknown`: `artists` is not normalized on parse, and an index write
// that threw on a malformed entry would take ingest down.
export function artistNames(artists: unknown): string[] {
  const out = new Set<string>()
  if (!Array.isArray(artists)) return []
  for (const entry of artists) {
    if (typeof entry !== 'object' || entry === null) continue
    const name = (entry as { name?: unknown }).name
    if (typeof name !== 'string') continue
    const trimmed = name.trim()
    if (trimmed) out.add(trimmed.toLowerCase())
  }
  return [...out]
}

// Every query token must prefix some haystack token. Shared by search and
// facet matching so the pickers agree with the filter.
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
