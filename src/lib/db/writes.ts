// Postgres write path for the event store — every event-store write the app
// makes (VEN-972 stage 2, sole store since VEN-980). Each function takes the
// DbConn rather than resolving it, so the PGlite tests drive the identical
// SQL production runs, and store.ts stays the one place that resolves the
// connection.
//
// What is deliberately absent is the point of the migration: no index
// bookkeeping. The redis writers this replaced spent most of their code
// keeping prefix sets, facet sets, and the feed zset consistent with the
// payloads; here the indexed columns and the generated tsvector maintain
// themselves, so an upsert is one statement and a delete is one DELETE.
//
// Pure module: no pg import (the client comes in as a parameter), no
// node-only APIs, so PGlite tests and the server bundle share it unchanged.

import { geoCellsOf } from '#/lib/events/geo'
import { parseAtUri } from '#/lib/events/parse'
import {
  artistNames,
  eventTokens,
  locationText,
  tokensOf,
} from '#/lib/events/text'
import { orderTsSql, pgTsMs } from './migrations'
import type { DbConn } from './migrations'
import type { ExtrasTarget } from '#/lib/events/parse'
import type { RepoState } from '#/lib/events/store'
import type { EventExtras, EventLocation, VenueEvent } from '#/lib/events/types'

// The record half of an event's search haystack: exactly the eventTokens set
// (name, description, locations, link names, tags,
// record artists). Emitted as the *token list*, not the raw prose:
// to_tsvector('simple', …) must yield exactly the tokens tokenize() produces
// ("Malmö" → "malmo", "don't" → "don t"), or a query tokenized in JS would miss
// what the column holds. Feeding the
// tsvector pre-tokenized text is what keeps one tokenizer authoritative.
//
// Persisted as the record_text column, so the joined search_text can be
// recomputed *in SQL* when the sidecar half changes (see joinedSearchSql) —
// without a stored record half, every extras write would have to round-trip
// the payload and re-tokenize it in JS, racing any concurrent event upsert.
//
// RECORD_TEXT_MAX can clip the tail of a very long description, so this is
// not quite eventTokens (see the note in db/reads.ts).
export function eventSearchText(e: VenueEvent): string {
  return capTokens([...eventTokens(e)].join(' '), RECORD_TEXT_MAX)
}

// The stored venue name, or null — never an empty string, which is the one
// value the column's migration rules out. A name of nothing but NULs survives
// cleanStr (NUL is not whitespace) and strips to '' here.
function venueNameParam(extras: EventExtras): string | null {
  const name = extras.venueName ? stripNul(extras.venueName).trim() : ''
  return name || null
}

// The sidecar half of the haystack: the artist names and the venue name, same
// tokenizer. The venue name belongs here and not on the record half — the
// calendar record has no field for it, so for every event published through
// the shared VenueCMS identity a search for the venue would otherwise miss
// its own events (VEN-1027).
export function extrasSearchText(extras: EventExtras): string {
  // Venue name FIRST, for the reason eventTokens puts prose last: the cap
  // clips the tail, and a sidecar big enough to hit it must not lose the one
  // short field a reader actually types.
  const names = extras.venueName ? [extras.venueName] : []
  names.push(...artistNames(extras.artists))
  return capTokens([...tokensOf(names)].join(' '), EXTRAS_TEXT_MAX)
}

// ISO string Postgres can cast, or null — never a throw: record timestamps
// come off the open network, and one unparseable date must not fail the
// statement that carries 49 other events. The renderability bounds live with
// the schema's clock (pgTsMs, db/migrations.ts); failing them here matters
// because a single far-future record would otherwise pass the ingest gate,
// fail its whole pg chunk deterministically, and wedge that repo's rev behind
// the propagating mirror on every retry (the stripNul rationale, for dates).
// Such an event reads as undated.
function tsOrNull(value: string | undefined): string | null {
  const ms = pgTsMs(value)
  return ms === null ? null : new Date(ms).toISOString()
}

function lowerTags(tags: string[]): string[] {
  return [...new Set(tags.map((t) => stripNul(t.toLowerCase())))]
}

// The location filter's haystack (see the events-locations-text migration):
// every locationText field, lowercased in JS the same way the filter value is —
// one entry per field so a substring cannot straddle a field boundary.
function locationsText(locations: EventLocation[]): string[] {
  const out = new Set<string>()
  for (const l of locations) {
    for (const v of locationText(l)) out.add(stripNul(v.toLowerCase()))
  }
  return [...out]
}

// Postgres rejects U+0000 outright — in text params ("invalid byte sequence
// for encoding UTF8") and inside jsonb ("unsupported Unicode escape
// sequence") — and record strings come off the open network. One hostile NUL
// must not fail the statement carrying 99 other events, and because the
// propagating mirror holds revs/cursors back on failure, a *deterministic*
// statement error would wedge that window/repo on every retry. Stripping is
// safe: NUL carries no meaning in any field this store reads.
function stripNul(value: string): string {
  return value.includes('\u0000') ? value.replaceAll('\u0000', '') : value
}

// JSON payloads get the same treatment, applied to each string BEFORE
// serialization — not as a replaceAll over the serialized form, where the
// escape of an actual NUL (\u0000) is a substring of how the literal
// 7-character text \u0000 serializes (\\u0000), and stripping it there
// would leave a bare backslash that breaks the JSON. Object keys are walked
// too: jsonb rejects the NUL escape wherever it appears.
function stripNulDeep(value: unknown): unknown {
  if (typeof value === 'string') return stripNul(value)
  if (Array.isArray(value)) return value.map(stripNulDeep)
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      out[stripNul(k)] = stripNulDeep(v)
    }
    return out
  }
  return value
}

function jsonParam(value: unknown): string {
  return JSON.stringify(stripNulDeep(value))
}

// The generated `search` column errors past tsvector's 1MiB limit, so the
// haystack halves are capped well under it (tokens are overwhelmingly ASCII,
// and the two halves join into one tsvector). A record big enough to hit
// this is garbage or hostile; truncating its tail loses search precision on
// that one event instead of wedging ingest. Cut at a token boundary so no
// partial token matches queries its full form would not.
const RECORD_TEXT_MAX = 400_000
const EXTRAS_TEXT_MAX = 100_000

function capTokens(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.lastIndexOf(' ', max)
  return text.slice(0, cut > 0 ? cut : max)
}

// An event paired with the key triple parsed from its URI. The key columns
// are populated from this parse — not from the payload's own did/rkey fields
// — because the dedupe below and the statement's ON CONFLICT target must
// agree on one identity: a legacy or hand-repaired payload whose fields
// disagree with its uri would otherwise slip past the dedupe and kill the
// whole chunk with "ON CONFLICT DO UPDATE command cannot affect row a second
// time".
type EventRow = {
  e: VenueEvent
  id: { did: string; collection: string; rkey: string }
}

// One row of the events table: the column name, the cast its parameter needs
// in a VALUES list, and where the value comes from. Every per-column artifact
// of pgUpsertEvents — the column list, the VALUES placeholders, the
// parameters, and the ON CONFLICT set list — derives from this table, so a
// new indexed column is one entry here instead of four positional edits that
// can silently land one slot apart.
//
// `cid` is deliberately NOT a column here: the recovered cid is a sidecar
// that record upserts never touch — written only by pgSetEventCid, while the
// record's own inline cid travels in the payload. Readers take
// coalesce(payload->>'cid', cid): inline wins, the sidecar fills gaps.
// Folding both into one upsert-maintained column
// was wrong both ways: keeping the old value serves a stale inline cid after
// the record re-publishes without one; taking the new value erases a
// recovered cid on every re-ingest.
type EventField = {
  column: string
  cast: '' | '::jsonb' | '::timestamptz' | '::text[]'
  value: (row: EventRow) => unknown
}

const EVENT_FIELDS: EventField[] = [
  { column: 'did', cast: '', value: ({ id }) => id.did },
  { column: 'collection', cast: '', value: ({ id }) => id.collection },
  { column: 'rkey', cast: '', value: ({ id }) => id.rkey },
  { column: 'uri', cast: '', value: ({ e }) => stripNul(e.uri) },
  { column: 'payload', cast: '::jsonb', value: ({ e }) => jsonParam(e) },
  { column: 'name', cast: '', value: ({ e }) => stripNul(e.name) },
  {
    column: 'starts_at',
    cast: '::timestamptz',
    value: ({ e }) => tsOrNull(e.startsAt),
  },
  {
    column: 'ends_at',
    cast: '::timestamptz',
    value: ({ e }) => tsOrNull(e.endsAt),
  },
  {
    column: 'created_at',
    cast: '::timestamptz',
    value: ({ e }) => tsOrNull(e.createdAt),
  },
  {
    column: 'mode',
    cast: '',
    value: ({ e }) => (e.mode ? stripNul(e.mode) : null),
  },
  {
    column: 'status',
    cast: '',
    value: ({ e }) => (e.status ? stripNul(e.status) : null),
  },
  { column: 'tags', cast: '::text[]', value: ({ e }) => lowerTags(e.tags) },
  {
    column: 'locations',
    cast: '::jsonb',
    value: ({ e }) => jsonParam(e.locations),
  },
  {
    column: 'locations_text',
    cast: '::text[]',
    value: ({ e }) => locationsText(e.locations),
  },
  {
    column: 'artist_names',
    cast: '::text[]',
    value: ({ e }) => artistNames(e.artists).map(stripNul),
  },
  {
    column: 'geo_cells',
    cast: '::text[]',
    value: ({ e }) => geoCellsOf(e.locations),
  },
  { column: 'source', cast: '', value: ({ e }) => e.source },
  { column: 'record_text', cast: '', value: ({ e }) => eventSearchText(e) },
]

const EVENT_COLUMNS = EVENT_FIELDS.map((f) => f.column).join(', ')
const EVENT_SELECT = EVENT_FIELDS.map((f) => `v.${f.column}`).join(', ')
const KEY_COLUMNS = new Set(['did', 'collection', 'rkey'])
const MUTABLE_COLUMNS = EVENT_FIELDS.map((f) => f.column).filter(
  (column) => !KEY_COLUMNS.has(column),
)
const EVENT_CONFLICT_SET = MUTABLE_COLUMNS.map(
  (column) => `${column} = excluded.${column}`,
).join(', ')
// True when a conflicting row differs from what is stored. A resync re-reads a
// repo's whole collection whenever anything in the repo changed, so most rows
// arrive identical, and rewriting those only churns WAL and dead tuples.
const columnsOf = (table: string) =>
  [...MUTABLE_COLUMNS, 'search_text'].map((c) => `${table}.${c}`).join(', ')
const EVENT_CHANGED = `(${columnsOf('events')}) is distinct from (${columnsOf('excluded')})`

// The one join rule for search_text, spelled once: record tokens, then the
// sidecar's tokens when a sidecar row exists. pgUpsertEvents applies it to
// the incoming VALUES row and again to the committed rows; refreshJoinedSearch
// re-applies it when the sidecar changes. All pure SQL over record_text, so
// no writer can tokenize differently.
function joinedSearchSql(recordText: string, did: string, rkey: string) {
  return `${recordText} || coalesce((
    select ' ' || x.search_text from event_extras x
    where x.did = ${did} and x.rkey = ${rkey}
  ), '')`
}

// Keeps each statement's parameter list far from pg's 65535 cap (17 params
// per row) while still batching a whole backfill chunk into one round trip.
const UPSERT_ROWS = 100

// Rows this writer can actually key: a URI that does not parse as a
// three-segment at:// reference has no collection for the primary key.
// Nothing produces one today (every ingest path builds URIs through atUri),
// so this is skip-and-warn defense: inventing a fallback collection would
// silently collapse distinct malformed URIs onto one pg row. The result is
// deduped on the parsed triple, last write wins — the same dedupe
// upsertEvents does by URI, re-applied here on the exact identity the
// statement conflicts on so the invariant is this module's, not a comment
// about its caller.
function keyedRows(events: VenueEvent[]): EventRow[] {
  const byKey = new Map<string, EventRow>()
  for (const e of events) {
    const id = parseAtUri(stripNul(e.uri))
    if (!id) {
      console.warn('[db] skipping event with unkeyable uri', e.uri)
      continue
    }
    byKey.set(`${id.did}/${id.collection}/${id.rkey}`, { e, id })
  }
  return [...byKey.values()]
}

// Upsert a batch of events. Two statements per chunk:
//
// 1. The INSERT lands every row with the joined haystack — record tokens
//    plus whatever sidecar the statement's snapshot can see.
// 2. A follow-up refresh re-joins the chunk's keys against the *committed*
//    extras table. This closes the concurrent-writer race: jetstream applies
//    an event and its sidecar concurrently, and under READ COMMITTED the
//    INSERT's subquery cannot see an extras row that has not committed yet,
//    while the extras leg's own refresh cannot see this uncommitted event
//    row — both legs "succeed" and the join is lost until the repo next
//    publishes. With both writers refreshing after their own insert commits,
//    whichever commits second always sees the other's row (statements on one
//    connection run in sequence, so each refresh starts strictly after its
//    own insert committed). Guarded on the value actually changing rather
//    than on a sidecar existing: an exists() gate would re-open the race in
//    the delete direction (a concurrently deleted sidecar's tokens would
//    stay in search_text with no row left to trigger a refresh), and the
//    distinct-guard keeps the steady state a read, not a tuple rewrite.
export async function pgUpsertEvents(
  db: DbConn,
  events: VenueEvent[],
): Promise<void> {
  const keyed = keyedRows(events)
  for (let start = 0; start < keyed.length; start += UPSERT_ROWS) {
    const chunk = keyed.slice(start, start + UPSERT_ROWS)
    const params: unknown[] = []
    const rows = chunk.map((row) => {
      const base = params.length
      params.push(...EVENT_FIELDS.map((f) => f.value(row)))
      const placeholders = EVENT_FIELDS.map(
        (f, i) => `$${base + i + 1}${f.cast}`,
      )
      return `(${placeholders.join(', ')})`
    })
    await db.query(
      `insert into events (${EVENT_COLUMNS}, search_text)
       select ${EVENT_SELECT},
              ${joinedSearchSql('v.record_text', 'v.did', 'v.rkey')}
       from (values ${rows.join(', ')}) as v(${EVENT_COLUMNS})
       on conflict (did, collection, rkey) do update set
         ${EVENT_CONFLICT_SET},
         search_text = excluded.search_text,
         updated_at = now()
       where ${EVENT_CHANGED}`,
      params,
    )
    await db.query(
      `update events e
       set search_text = ${joinedSearchSql('e.record_text', 'e.did', 'e.rkey')},
           updated_at = now()
       from unnest($1::text[], $2::text[]) as k(did, rkey)
       where e.did = k.did and e.rkey = k.rkey
         and e.search_text is distinct from
           ${joinedSearchSql('e.record_text', 'e.did', 'e.rkey')}`,
      [chunk.map((r) => r.id.did), chunk.map((r) => r.id.rkey)],
    )
  }
}

// Recompute the joined search_text of every event row at (did, rkey) from its
// stored record half and the sidecar's committed row — how an extras write
// reaches the haystacks of events that were upserted before it arrived. At
// most one row per configured collection matches, and the distinct-guard
// makes the no-change case (a re-walk re-crediting identical artists) a read
// instead of a tuple rewrite — while still *healing* any drifted row, which
// is why this runs unconditionally rather than behind a did-the-sidecar-
// change check that would leave drift in place forever.
async function refreshJoinedSearch(
  db: DbConn,
  target: ExtrasTarget,
): Promise<void> {
  await db.query(
    `update events e
     set search_text = ${joinedSearchSql('e.record_text', 'e.did', 'e.rkey')},
         updated_at = now()
     where e.did = $1 and e.rkey = $2
       and e.search_text is distinct from
         ${joinedSearchSql('e.record_text', 'e.did', 'e.rkey')}`,
    [target.did, target.rkey],
  )
}

// The sidecar row, written whole: a published extras record replaces what the
// last one said, so every column it owns is in the conflict set. Leaving one
// out would let a cleared venue name (or lineup) survive forever.
export async function pgUpsertExtras(
  db: DbConn,
  target: ExtrasTarget,
  extras: EventExtras,
): Promise<void> {
  const names = artistNames(extras.artists).map(stripNul)
  await db.query(
    `insert into event_extras
       (did, rkey, artists, artist_names, venue_name, search_text)
     values ($1, $2, $3::jsonb, $4::text[], $5, $6)
     on conflict (did, rkey) do update set
       artists = excluded.artists,
       artist_names = excluded.artist_names,
       venue_name = excluded.venue_name,
       search_text = excluded.search_text,
       updated_at = now()`,
    [
      target.did,
      target.rkey,
      jsonParam(extras.artists),
      names,
      venueNameParam(extras),
      extrasSearchText(extras),
    ],
  )
  await refreshJoinedSearch(db, target)
}

export async function pgDeleteExtras(
  db: DbConn,
  target: ExtrasTarget,
): Promise<void> {
  await db.query(`delete from event_extras where did = $1 and rkey = $2`, [
    target.did,
    target.rkey,
  ])
  await refreshJoinedSearch(db, target)
}

// The sidecar-ownership guard, spelled once (the joinedSearchSql precedent):
// a (did, rkey) sidecar is reclaimable only while no event row in ANY
// collection still holds the pair — `survives` narrows which rows count as
// holders (pgTrimEvents passes its horizon predicate, so the rows its own
// CTE is deleting don't). Correlated to the target alias `x`, so both
// writers interpolate it unchanged. The extras key has moved once already
// (VEN-847); two hand-written copies of this rule drifting apart is how a
// live twin silently loses its artists — or strands a sidecar forever.
// The probe reaches events by (did, rkey), which no index serves beyond the
// PK's did prefix — deliberate: the scan is bounded by one repo's events (a
// repo is one account), too small to earn an index every write maintains.
function noSurvivingTwinSql(survives = 'true'): string {
  return `not exists (
    select 1 from events e
    where e.did = x.did and e.rkey = x.rkey and ${survives}
  )`
}

// Delete one event row; the sidecar goes with it only when no twin in another
// collection still references the (did, rkey), because a rewrite cannot be
// counted on to heal a premature drop (the backfill rev-skips a repo that
// hasn't published since). The key comes from the URI, not from what the
// DELETE returned: a delete op can arrive for an event this store never
// held (it may have aged out, or the sidecar may have landed first) while
// its sidecar is present, and skipping the reclaim then would strand that
// sidecar to re-credit a future same-rkey event.
//
// Two statements rather than one CTE on purpose: a data-modifying CTE's
// outer query reads the statement-start snapshot, where the event row still
// exists, so the not-exists guard would never pass. A crash between the two
// leaves an orphan sidecar — a normal store state anyway (sidecars arrive
// before their events during replay), reclaimed if the pair's record history
// ever replays its delete.
export async function pgDeleteEvent(db: DbConn, uri: string): Promise<void> {
  await db.query(`delete from events where uri = $1`, [uri])
  const id = parseAtUri(uri)
  if (!id) return
  await db.query(
    `delete from event_extras x
     where x.did = $1 and x.rkey = $2
       and ${noSurvivingTwinSql()}`,
    [id.did, id.rkey],
  )
}

// Retention (VEN-972 stage 4): trimStore is one DELETE on the ingest
// horizon. orderTsSql is the same clock the JS ingest gate admits by
// (eventTimeMs) and every reader's horizonClause filters by, so the store's
// horizon enforcers cannot disagree. Everything else the redis trim used to
// do has no job here: no capacity pass or rev invalidation (Postgres
// has no memory ceiling, so no in-horizon event is ever evicted out from
// under a repo's rev), no rescore of stale scores (the clause reads the
// columns, not a cached score), and no index bookkeeping (the indexes are on
// the deleted rows). Idempotent, and re-run every sweep with a fresh cutoff,
// so a failed run heals on the next one. One unbatched statement is safe at
// this store's scale by construction: the horizon bounds the whole table to
// ~a month of events, so even the worst backlog (a long pg outage, a
// shrunk EVENT_MAX_AGE_DAYS) is a one-table sweep, far inside the client's
// 10s query budget.
//
// The sidecar reclaim is scoped to the rows this DELETE killed — the
// pgDeleteEvent rule, not a global orphan sweep: a sidecar that arrived
// ahead of its event (a normal replay state) must survive the trim, because
// the cursor has already passed it and the repo's rev-skip means no later
// walk is guaranteed to re-credit it.
//
// One statement, unlike pgDeleteEvent's two. The snapshot problem is the
// same — a data-modifying CTE's outer query reads the statement-start
// snapshot, where every row the CTE deleted still exists, so pgDeleteEvent's
// plain not-exists guard would never pass — but the trim's predicate is
// total (the coalesce bottoms out at 'epoch', never null), so every row in
// the snapshot is strictly behind the cutoff (deleted) or at/after it
// (survivor), and the guard inverts: "no twin at or after the cutoff" IS "no
// surviving twin". That inversion is what buys atomicity: the reclaim is
// dead-pair-scoped, so if a separate extras statement died after the events
// DELETE committed (the pool autocommits each statement), no later sweep's
// DELETE would return those pairs again — the stranded sidecars would sit
// until the age sweep below reached them, a full horizon window of rows
// crediting artists to events the store no longer has. One statement keeps
// the pair's two halves in lockstep.
// The snapshot reasoning additionally leans on the ingest lease: the only
// writers that touch the time columns (event upserts) run inside the same
// lease as the trim, so no mid-statement update can promote a twin the
// guard's snapshot read as aged (out-of-lease writers — cid, presence —
// never move an event across the horizon). The lease can lapse (forceReplay
// proceeds leaseless when redis cannot answer the SET NX), and a racing
// walk could then lose a shared sidecar to this statement — but that same
// walk upserts the pair's extras right beside its events, re-creating the
// row it lost the race for.
//
// The second statement is the sidecar horizon: extras records carry no
// dates, so no ingest gate bounds them, and a sidecar whose event never
// qualified for the store (an archive publishing artists for shows the
// horizon rejects) is in neither the dead set nor pgDeleteEvent's path —
// without an age bound the extras table grows monotonically forever.
// updated_at is the clock: every upsert refreshes it, so "older than the
// horizon AND no event holds the pair" can only describe a sidecar whose
// event has not existed for a full horizon window — far past the
// minutes-scale pre-arrival correlation this reclaim must spare. A
// same-repo late event cannot lose by this: it only appears via a repo
// change whose walk re-upserts that repo's extras alongside it. The one
// accepted loss is the cross-repo shape (repo A's extras targeting repo
// B's event, which the backfill deliberately passes through): if B stays
// unwalked for a full horizon window, the sweep takes A's sidecar and B's
// own walk cannot re-create it — a chain rare enough (discovery walks
// every known repo on its cadence) to trade against the alternative, a
// table nothing bounds. It also backstops pgDeleteEvent's documented crash
// window (an orphan left between its two statements ages into this sweep).
// Statement-split from the CTE on purpose: it is globally idempotent (its
// candidates re-qualify every sweep), so unlike the dead-pair reclaim it
// needs no atomicity with the events DELETE.
export async function pgTrimEvents(
  db: DbConn,
  cutoffMs: number,
): Promise<void> {
  const cutoff = new Date(cutoffMs).toISOString()
  await db.query(
    `with dead as (
       delete from events e
       where ${orderTsSql('e')} < $1::timestamptz
       returning e.did, e.rkey
     )
     delete from event_extras x
     using dead d
     where x.did = d.did and x.rkey = d.rkey
       and ${noSurvivingTwinSql(`${orderTsSql('e')} >= $1::timestamptz`)}`,
    [cutoff],
  )
  await db.query(
    `delete from event_extras x
     where x.updated_at < $1::timestamptz
       and ${noSurvivingTwinSql()}`,
    [cutoff],
  )
}

// Recovered-cid sidecar (see setEventCid): the cid column is written only
// here, unconditionally — the latest recovered cid wins. The record's own
// inline cid lives
// in the payload and beats this column at read time, so a fill can never
// shadow what the record currently says. A missing row writes nothing.
export async function pgSetEventCid(
  db: DbConn,
  uri: string,
  cid: string,
): Promise<void> {
  await db.query(
    `update events set cid = $2, updated_at = now() where uri = $1`,
    [uri, cid],
  )
}

export async function pgSetMeta(
  db: DbConn,
  field: string,
  value: string,
): Promise<void> {
  await db.query(
    `insert into meta (field, value) values ($1, $2)
     on conflict (field) do update set
       value = excluded.value,
       updated_at = now()`,
    [field, value],
  )
}

// Row existence in repo_state *is* membership of the known-repo set, so
// registering a repo is an insert that must not disturb state an earlier
// sync already recorded.
export async function pgAddKnownRepos(
  db: DbConn,
  dids: string[],
): Promise<void> {
  if (!dids.length) return
  await db.query(
    `insert into repo_state (did)
     select unnest($1::text[])
     on conflict (did) do nothing`,
    [dids],
  )
}

export async function pgMarkRepoSynced(
  db: DbConn,
  did: string,
  atMs: number,
): Promise<void> {
  await db.query(
    `insert into repo_state (did, synced_at_ms) values ($1, $2)
     on conflict (did) do update set synced_at_ms = excluded.synced_at_ms`,
    [did, atMs],
  )
}

// Full replace of the resolution/rev columns, never a merge: a state written
// without `pds` must clear a stale cached endpoint, not keep it.
// `synced_at_ms` is the one column this writer never owns — it belongs to
// pgMarkRepoSynced, which the sweep calls on its own cadence.
export async function pgSetRepoState(
  db: DbConn,
  did: string,
  state: RepoState,
): Promise<void> {
  await db.query(
    `insert into repo_state (did, pds, pds_at_ms, rev, gen, presence_failed)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (did) do update set
       pds = excluded.pds,
       pds_at_ms = excluded.pds_at_ms,
       rev = excluded.rev,
       gen = excluded.gen,
       presence_failed = excluded.presence_failed`,
    [
      did,
      state.pds ? stripNul(state.pds) : null,
      state.pdsAt ?? null,
      state.rev ? stripNul(state.rev) : null,
      state.gen ?? null,
      state.presenceFailed === true,
    ],
  )
}

export async function pgSetVenuePresence(
  db: DbConn,
  did: string,
  json: string,
): Promise<void> {
  await db.query(
    `insert into venue_presence (did, record) values ($1, $2)
     on conflict (did) do update set
       record = excluded.record,
       updated_at = now()`,
    [did, stripNul(json)],
  )
}

export async function pgDeleteVenuePresence(
  db: DbConn,
  did: string,
): Promise<void> {
  await db.query(`delete from venue_presence where did = $1`, [did])
}
