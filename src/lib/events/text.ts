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

// Every searchable token of an event: name, location fields, link names, tags,
// and artist names.
//
// Descriptions are deliberately *not* searchable (VEN-971). The prefix
// fan-out is what the store spends its memory on, and description prose was
// almost all of it: measured over one real repo's 36 records, 801 index
// entries per event with descriptions against 46 without — a 17x cut. At the
// event cap the text index alone wanted ~534 MB against ~13 MB of actual
// event payloads, which is what drove production's redis to `maxmemory`,
// where writes are refused. That took ingest and sign-in down together and
// left most of the network's events unindexed.
//
// The alternative — index the short fields but keep matching descriptions —
// was worse than it looks: the index would no longer decide a text query, so
// the candidate set it returns is a subset of the predicate's matches rather
// than a superset, and no amount of payload filtering downstream can add back
// an event the index never offered. Search would miss events it claimed to
// cover. Keeping one haystack for both the index and `matchesQuery` keeps the
// redis and memory stores answering identically.
//
// One population is still outside this set either way: artists that exist
// only in the extras sidecar. `eventPrefixes` is computed from the record,
// which for atproto events never carries `artists`, and `upsertExtras`
// maintains the artist *facet* set but no prefix entries — while the read
// paths join the sidecar in before calling `matchesQuery`. So a sidecar-only
// artist name is findable only when the query intersects to nothing and
// `searchEventsByText` falls back to a scan; a query sharing a prefix with
// some indexed token answers from the index and misses it. That predates
// VEN-971 and is left alone here rather than growing the hand-rolled index
// further — Postgres indexes the joined row and the split disappears.
//
// Accepted product trade: a query that only appears in an event's description
// no longer finds it. This is the cheap version of the fix — full-text search
// over descriptions comes back for free on the Postgres store (a `tsvector`
// column costs no application-managed index), which is the planned
// replacement for this whole keyspace.
export function eventTokens(e: VenueEvent): Set<string> {
  return tokensOf([
    e.name,
    ...e.locations.flatMap(locationText),
    ...e.uris.map((u) => u.name ?? u.uri),
    ...e.tags,
    ...(e.artists ?? []).map((a) => a.name),
  ])
}

// Exported for the Postgres haystack builders (src/lib/db/writes.ts): every
// tokenize-and-dedupe pass must run through here, or the SQL haystack drifts
// from the eventTokens set matchesQuery filters by.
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

// Artist names worth indexing, lowercased and deduped — the facet identity
// shared by the redis artist sets and the Postgres artist_names columns, so
// the two stores can never disagree about which name a credit indexes under.
// Takes `unknown` rather than the declared type on purpose: these come out of
// JSON written by older builds or repaired by hand, and event parsing does not
// normalize `artists` the way it does the other array fields. An index write
// that threw on a malformed entry would take the whole ingest pipeline down
// with it.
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

export function prefixesOf(token: string): string[] {
  const t = token.slice(0, MAX_PREFIX)
  const out: string[] = []
  for (let i = 1; i <= t.length; i++) out.push(t.slice(0, i))
  return out
}

// All prefix-index entries an event occupies in redis. Also the per-event
// memory budget of the text index; every caller (write diff, removal) must
// agree on this set or the index leaks members no later pass can find — which
// is why narrowing eventTokens needs the one-time migration in trimStore.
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
