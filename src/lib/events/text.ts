import type { EventLocation, VenueEvent } from './types'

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
// link names, tags, and artist names.
//
// The one haystack, now that Postgres is the only store (VEN-980). It had to
// be two for a while: the redis prefix index fanned every token out to one
// set per prefix, and description prose was almost all of that cost —
// measured over one real repo's 36 records, 801 index entries per event with
// descriptions against 46 without. At the event cap the text index alone
// wanted ~534 MB against ~13 MB of actual payloads, which is what drove
// production's redis to `maxmemory` and took ingest and sign-in down
// together (VEN-971). So descriptions came out of the index, and with them
// out of this set — because an index that cannot *offer* a candidate can
// never have it filtered back in, and a predicate matching more than the
// index covers makes search miss events it claims to cover.
//
// A tsvector column costs no application-managed fan-out, so Postgres
// carries descriptions for free (see eventSearchText) and the split has no
// reason to survive the redis leg. Sidecar-only artists stop being a special
// case with it: pg joins the sidecar's tokens into the same haystack, and
// every read path merges the sidecar in before calling `matchesQuery`, so
// both sides see the same credits.
export function eventTokens(e: VenueEvent): Set<string> {
  // Description LAST, and that order is load-bearing: the Postgres haystack
  // is this set joined and truncated at RECORD_TEXT_MAX (see eventSearchText),
  // so whatever trails the list is what an oversized record loses. Prose is
  // the right thing to clip; the short fields are what a user types.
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

// As-you-type semantics, the JS twin of the prefix tsquery pgLoadFeedPage
// builds (see reads.ts qClause): "berl" matches Berlin; "rlin" does not.
//
// Reads the same fields the SQL haystack does — descriptions included since
// VEN-980 — but NOT interchangeably with it, and no caller should re-apply
// this over a store `q` answer. Two residual asymmetries, in both
// directions: RECORD_TEXT_MAX clips an oversized record's tail out of
// search_text (SQL matches fewer), while search_text carries the union of
// the record's artist tokens and the sidecar's where this reads the merged
// event, whose sidecar replaces them (SQL matches more). See the note in
// lib/map/functions.ts, the one caller that had the choice.
export function matchesQuery(e: VenueEvent, q: string): boolean {
  const tokens = queryTokens(q)
  if (!tokens.length) return true
  return tokensMatchPrefixes(eventTokens(e), tokens)
}
