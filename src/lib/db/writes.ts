// Postgres write path for the event store (VEN-972 stage 2) — the SQL twins
// of the redis writers in src/lib/events/store.ts. Each function takes the
// DbConn rather than resolving it, so the PGlite tests drive the identical
// SQL production runs, and store.ts stays the one place that decides *whether*
// a Postgres leg runs (DATABASE_URL set → getDb() non-null).
//
// What is deliberately absent is the point of the migration: no index
// bookkeeping. The redis writers spend most of their code keeping prefix
// sets, facet sets, and the feed zset consistent with the payloads; here the
// indexed columns and the generated tsvector maintain themselves, so an
// upsert is one statement and a delete is one DELETE.
//
// Pure module: no pg import (the client comes in as a parameter), no
// node-only APIs, so PGlite tests and the server bundle share it unchanged.

import { geoCellsOf } from '#/lib/events/geo'
import { parseAtUri } from '#/lib/events/parse'
import {
  artistNames,
  eventTokens,
  locationText,
  tokenize,
  tokensOf,
} from '#/lib/events/text'
import { orderTsSql } from './migrations'
import type { DbConn } from './migrations'
import type { ExtrasTarget } from '#/lib/events/parse'
import type { RepoState } from '#/lib/events/store'
import type { EventArtist, EventLocation, VenueEvent } from '#/lib/events/types'

// The record half of an event's search haystack: every token eventTokens
// indexes (name, locations, link names, tags, record artists) plus the
// description — which comes back here after VEN-971 priced it out of the
// redis prefix index. Emitted as the *token list*, not the raw prose:
// to_tsvector('simple', …) must yield exactly the tokens tokenize() produces
// ("Malmö" → "malmo", "don't" → "don t"), or the SQL search and the in-memory
// matchesQuery would disagree about which events a query matches. Feeding the
// tsvector pre-tokenized text is what keeps one tokenizer authoritative.
//
// Persisted as the record_text column, so the joined search_text can be
// recomputed *in SQL* when the sidecar half changes (see joinedSearchSql) —
// without a stored record half, every extras write would have to round-trip
// the payload and re-tokenize it in JS, racing any concurrent event upsert.
export function eventSearchText(e: VenueEvent): string {
  const tokens = eventTokens(e)
  for (const t of tokenize(e.description ?? '')) tokens.add(t)
  return capTokens([...tokens].join(' '), RECORD_TEXT_MAX)
}

// The sidecar half of the haystack: the artist names, same tokenizer.
export function extrasSearchText(artists: EventArtist[]): string {
  return capTokens(
    [...tokensOf(artistNames(artists))].join(' '),
    EXTRAS_TEXT_MAX,
  )
}

// ISO string Postgres can cast, or null — never a throw: record timestamps
// come off the open network, and one unparseable date must not fail the
// statement that carries 49 other events.
//
// The bounds are the years toISOString renders in the plain 4-digit form:
// outside them it emits the expanded form ('+010000-…', '-000001-…'), which
// Postgres rejects ("time zone displacement out of range") — and because JS
// Date.parse accepts those expanded years, a single far-future record would
// otherwise pass the ingest gate, fail its whole pg chunk deterministically,
// and wedge that repo's rev behind the propagating mirror on every retry
// (the stripNul rationale, for dates). Such an event reads as undated.
const PG_TS_MIN_MS = Date.parse('0001-01-01T00:00:00.000Z')
const PG_TS_MAX_MS = Date.parse('9999-12-31T23:59:59.999Z')

function tsOrNull(value: string | undefined): string | null {
  if (!value) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms) || ms < PG_TS_MIN_MS || ms > PG_TS_MAX_MS) {
    return null
  }
  return new Date(ms).toISOString()
}

function lowerTags(tags: string[]): string[] {
  return [...new Set(tags.map((t) => stripNul(t.toLowerCase())))]
}

// The location filter's haystack (see the events-locations-text migration):
// every locationText field, lowercased in JS so the SQL leg matches exactly
// the strings filterEvents lowercases — one entry per field so a substring
// cannot straddle a field boundary.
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
// `cid` is deliberately NOT a column here: in redis the recovered cid lives
// in its own sidecar key that record upserts never touch, and the pg cid
// column keeps exactly that meaning — written only by pgSetEventCid, while
// the record's own inline cid travels in the payload. Readers take
// coalesce(payload->>'cid', cid), the same "inline wins, sidecar fills gaps"
// rule the redis reads apply. Folding both into one upsert-maintained column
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
const EVENT_CONFLICT_SET = EVENT_FIELDS.filter(
  (f) => !KEY_COLUMNS.has(f.column),
)
  .map((f) => `${f.column} = excluded.${f.column}`)
  .join(', ')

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
         updated_at = now()`,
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

export async function pgUpsertExtras(
  db: DbConn,
  target: ExtrasTarget,
  artists: EventArtist[],
): Promise<void> {
  const names = artistNames(artists).map(stripNul)
  await db.query(
    `insert into event_extras (did, rkey, artists, artist_names, search_text)
     values ($1, $2, $3::jsonb, $4::text[], $5)
     on conflict (did, rkey) do update set
       artists = excluded.artists,
       artist_names = excluded.artist_names,
       search_text = excluded.search_text,
       updated_at = now()`,
    [
      target.did,
      target.rkey,
      jsonParam(artists),
      names,
      extrasSearchText(artists),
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
// collection still references the (did, rkey) — the same guard the redis
// delete runs, because a rewrite cannot be counted on to heal a premature
// drop (the backfill rev-skips a repo that hasn't published since). The key
// comes from the URI, not from what the DELETE returned: a delete op can
// arrive for an event this store never held (stage-2 window: pg starts
// behind redis) while its sidecar was mirrored, and skipping the reclaim
// then would strand that sidecar to re-credit a future same-rkey event —
// redis reclaims in that state, so this must too.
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

// Retention (VEN-972 stage 4): the Postgres half of trimStore is one DELETE
// on the ingest horizon. orderTsSql is the same clock the redis trim evicts
// by (eventTimeMs) and every pg reader's horizonClause filters by, so the
// store's three horizon enforcers cannot disagree. Everything else the redis
// trim does has no job here: no capacity pass or rev invalidation (Postgres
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
// until the age sweep below reached them, a full horizon window in which pg
// extras diverge from redis's prompt same-MULTI reclaim and read as mirror
// losses to any parity check. One statement keeps the two stores' extras in
// lockstep.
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
// here, unconditionally — the latest recovered cid wins, exactly like the
// redis cidKey the RSVP path overwrites. The record's own inline cid lives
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

// Row existence in repo_state is the membership the redis REPOS_KEY set
// tracked, so registering a repo is an insert that must not disturb state an
// earlier sync already recorded.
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

// Full replace of the resolution/rev columns, matching the redis writer
// (hSet of the whole serialized state): a state written without `pds` must
// clear a stale cached endpoint, not keep it. `synced_at_ms` is the one
// column this writer never owns — it belongs to pgMarkRepoSynced, exactly as
// the redis twins live in separate hashes.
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
