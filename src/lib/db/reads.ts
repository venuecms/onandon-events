// Postgres read path for the event store — every event read the app makes
// (VEN-972 stage 3, sole store since VEN-980). Each function takes the
// DbConn rather than resolving it, so the PGlite tests drive the identical
// SQL production runs, and store.ts stays the one place that resolves the
// connection.
//
// What is deliberately absent is the point of the migration: no candidate
// narrowing, no streaming windows, no widen-on-empty fallbacks, and no
// index-readiness gates. The redis readers this replaced spent most of their
// code deciding how far the hand-rolled indexes could be *trusted*; here
// every filter is one WHERE clause the planner answers exactly, so
// `matchedExact` is always true and a count is a count.
//
// The tsvector haystack reads the eventTokens fields, descriptions included (see
// eventSearchText). RECORD_TEXT_MAX clips an oversized record's tail out of it,
// and search_text carries the union of the record's artist tokens and the
// sidecar's, where the artists on a served event are the sidecar's alone.
//
// Pure module: no pg import, no env reads, no node-only APIs, so PGlite tests
// and the server bundle share it unchanged.

import {
  EARTH_RADIUS_KM,
  FINITE_NUMBER_RE,
  effectiveRadiusKm,
  hasGeoCoords,
} from '#/lib/events/filter'
import { geoCoveringCells } from '#/lib/events/geo'
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  clampLimit,
  cursorOfFeedKey,
  decodeCursor,
} from '#/lib/events/page'
import {
  mergeExtras,
  normalizeStoredEvent,
  toArtists,
} from '#/lib/events/parse'
import { queryTokens } from '#/lib/events/text'
import { orderTsSql } from './migrations'
import type { DbConn } from './migrations'
import type { FeedCursor, FeedKey } from '#/lib/events/page'
import type { FeedPage, RepoState, VenueEventsPage } from '#/lib/events/store'
import { CARD_EVENT_OMITS, LEAN_EVENT_OMITS } from '#/lib/events/types'
import type {
  CardEvent,
  EventExtras,
  EventFilters,
  LeanEvent,
  VenueEvent,
} from '#/lib/events/types'

// --- row hydration ---------------------------------------------------------

// The sidecar columns every event-returning query overlays — the read-time
// join the redis path paid a second MGET for. One helper rather than a
// literal, because `joined: false` readers must still select the same column
// *names* (as nulls): a reader whose select omits one reads it as undefined
// and silently serves events with that half of the sidecar dropped, while the
// queries beside it serve the same events with it — and db.query<Row> is an
// unchecked assertion, so nothing catches it.
function extrasColumns(joined: boolean): string {
  const col = (name: string) => (joined ? `x.${name}` : 'null')
  return `${col('artists')} as extra_artists, ${col('venue_name')} as extra_venue_name`
}

// The join can never fan out: event_extras is keyed (did, rkey), so each
// event row matches at most one.
const EVENT_SELECT = `e.payload, ${extrasColumns(true)}`
const EXTRAS_JOIN = `left join event_extras x on x.did = e.did and x.rkey = e.rkey`

// The payload minus its bulk, for readers that scan many rows (see LeanEvent).
// The column is what crosses the wire, so this is the cut that saves transfer;
// dropping the fields in JS would not.
const LEAN_PAYLOAD = `(e.payload - '{${LEAN_EVENT_OMITS.join(',')}}'::text[]) as payload`

// The same cut for lists of event cards (see CardEvent).
const CARD_PAYLOAD = `(e.payload - '{${CARD_EVENT_OMITS.join(',')}}'::text[]) as payload`
const CARD_SELECT = `${CARD_PAYLOAD}, ${extrasColumns(true)}`

// Choose the window on the sort key alone, then read the payloads of just those
// rows. Selecting the payload beside the ORDER BY makes Postgres detoast it and
// apply the `-` to every match before the sort throws most of them away (on 10k
// seeded events, an unfiltered first page took 82ms that way and takes 18ms this
// way). The outer ORDER BY repeats the inner one because a join promises no
// order of its own.
function cardWindowSql(
  extraSelect: string,
  clauses: string[],
  order: string,
  limit: string,
): string {
  const windowJoin = clauses.some((c) => c.includes('x.')) ? EXTRAS_JOIN : ''
  return `select ${CARD_SELECT}${extraSelect}
    from (
      select e.uri from events e ${windowJoin}
      ${whereSql(clauses)}
      order by ${order}
      limit ${limit}
    ) w
    join events e on e.uri = w.uri
    ${EXTRAS_JOIN}
    order by ${order}`
}

type EventQueryRow = {
  payload: unknown
  extra_artists: unknown
  extra_venue_name: unknown
}

// A payload that does not look like an event is dropped rather than served.
// Nothing writes one (payloads come from jsonParam over a VenueEvent), so
// this is defense against a hand-repaired row — including the array
// normalization (normalizeStoredEvent) the rest of the app dereferences
// through.
function rowEvent(row: EventQueryRow): VenueEvent | null {
  const payload = row.payload
  if (!payload || typeof payload !== 'object') return null
  const e = payload as VenueEvent
  if (typeof e.uri !== 'string' || typeof e.name !== 'string') return null
  return mergeExtras(normalizeStoredEvent(e), rowExtras(row))
}

// The sidecar half of a row, back in the shape the ingest path wrote — so one
// merge rule (mergeExtras) serves both legs. A row with no sidecar joins as
// all-nulls, which reads as an absent sidecar rather than an empty one.
function rowExtras(row: EventQueryRow): EventExtras | null {
  const artists = toArtists(row.extra_artists)
  const venueName =
    typeof row.extra_venue_name === 'string'
      ? row.extra_venue_name.trim()
      : undefined
  if (!artists.length && !venueName) return null
  return venueName ? { artists, venueName } : { artists }
}

function rowEvents(rows: EventQueryRow[]): VenueEvent[] {
  const out: VenueEvent[] = []
  for (const row of rows) {
    const e = rowEvent(row)
    if (e) out.push(e)
  }
  return out
}

// --- feed order ------------------------------------------------------------

// The feed's sort key, matching src/lib/events/page.ts (keyOf/compareKeys):
// bucket 0 = upcoming or undated, bucket 1 = past — relative to the pinned
// clock — then (coalesce(starts_at, 'infinity'), uri) ascending within a
// bucket. NULL starts_at coalesces to 'infinity', the undated sentinel the
// feed index was built around (see the events_feed_idx comment); the uri
// tiebreak compares in byte order (collate "C") so it agrees with the JS
// code-unit compare no matter what collation the database was created with.
const SORT_TS = `coalesce(e.starts_at, 'infinity'::timestamptz)`

function bucketSql(now: string): string {
  return `(case when e.starts_at is not null and e.starts_at < ${now}::timestamptz then 1 else 0 end)`
}

function feedOrderSql(now: string): string {
  return `${bucketSql(now)}, ${SORT_TS}, e.uri collate "C"`
}

// The store's by-time clock (orderTsSql — see its note in migrations.ts).
// NOT the feed's SORT_TS: it reads an undated event by its createdAt
// (usually past), and keeps a live multi-day event current by its endsAt,
// where the feed coalesce would call the first upcoming and the second past.
// This is the clock the serving horizon, the facet browse slice, and the
// trim's DELETE all share.
const ORDER_TS = orderTsSql('e')

// The serving horizon (VEN-971): pgTrimEvents deletes rows whose ORDER_TS
// has fallen behind the cutoff, but only at the sweep's cadence — so between
// sweeps the store holds rows already past it. Every reader here imposes the
// horizon in SQL so those rows never serve; without it, a stalled sweep
// would quietly turn the 30-day retention policy off for reads.
function horizonClause(sql: SqlParams, cutoffMs: number): string {
  return `${ORDER_TS} >= ${push(sql, new Date(cutoffMs).toISOString())}::timestamptz`
}

// Millisecond epoch of the sort timestamp, for building the next cursor from
// the page's last row. numeric arithmetic, cast to float8 only at the end:
// event times are millisecond-precision, and an integer millisecond count is
// exact in a float8 — where multiplying a float8 epoch could land a hair off
// and break the cursor's equality resume.
const SORT_T_MS = `(extract(epoch from e.starts_at) * 1000)::float8`

type FeedRowKey = { t_ms: number | null; uri: string }

function feedKeyOf(row: FeedRowKey): FeedKey {
  return {
    t: row.t_ms === null ? Number.POSITIVE_INFINITY : Number(row.t_ms),
    uri: row.uri,
  }
}

// --- filters → WHERE -------------------------------------------------------

// A statement under construction: push() appends a parameter and returns its
// placeholder, so clause text and parameter positions can never drift apart.
type SqlParams = { params: unknown[] }

function push(sql: SqlParams, value: unknown): string {
  sql.params.push(value)
  return `$${sql.params.length}`
}

// JS String.prototype.includes has no wildcards, so the LIKE pattern must
// escape the characters LIKE would otherwise interpret.
function likeContains(value: string): string {
  return `%${value.replaceAll(/[\\%_]/g, '\\$&')}%`
}

// Postgres rejects a parameter carrying U+0000 ("invalid byte sequence for
// encoding UTF8"), and the write path strips NULs before storing — so a
// filter value with one can never match stored data anyway. It is answered
// as no-match instead of letting the parameter abort the whole statement.
function hasNul(value: string): boolean {
  return value.includes('\u0000')
}

// For identifier-ish params (cursor uris), where the intent is a plain
// string compare: stripping is the closest non-aborting behavior, and stored
// values never carry a NUL to be matched anyway.
function stripNulParam(value: string): string {
  return value.replaceAll('\u0000', '')
}

// A WHERE arm that matches nothing — the no-match verdict above.
const NEVER = 'false'

// tsquery lexemes cap at 2046 bytes, and to_tsquery *errors* past it rather
// than ignoring the word (to_tsvector silently drops over-long words on the
// write side, so such a token can match nothing anyway). Tokens are
// [a-z0-9]+ by construction, so bytes = chars.
const MAX_TSQUERY_TOKEN = 2046

function unanswerableQuery(q: string): boolean {
  return queryTokens(q).some((t) => t.length > MAX_TSQUERY_TOKEN)
}

// The tsquery for an as-you-type search: every token, prefix-matched, ANDed —
// tokensMatchPrefixes as Postgres evaluates it. Tokens are [a-z0-9]+ by
// construction (tokenize), so they need no quoting in tsquery syntax. Returns
// null for a query with no usable tokens, which matches everything.
function prefixTsquery(q: string): string | null {
  const tokens = queryTokens(q)
  if (!tokens.length) return null
  return tokens.map((t) => `${t}:*`).join(' & ')
}

// WHERE clauses for one EventFilters, over the aliases `e` (events) and `x`
// (the extras join). `q` reads the eventTokens haystack (see the module
// comment).
function filterClauses(f: EventFilters, sql: SqlParams): string[] {
  const clauses: string[] = []
  const q = f.q?.trim()
  if (q) {
    if (unanswerableQuery(q)) {
      clauses.push(NEVER)
    } else {
      const ts = prefixTsquery(q)
      if (ts) {
        clauses.push(`e.search @@ to_tsquery('simple', ${push(sql, ts)})`)
      }
    }
  }
  const tags = (f.tag ?? [])
    .map((tag) => tag.trim())
    .filter((tag) => tag && tag !== 'all')
  if (tags.length > 0) {
    // Any of them. tags are stored lowercased (facet identity); the filter
    // compares the same way. A value with a NUL can match nothing and can't be
    // sent, so it drops out, and a list of only those matches nothing.
    const usable = tags.filter((tag) => !hasNul(tag))
    clauses.push(
      usable.length > 0
        ? `e.tags && ${push(
            sql,
            usable.map((tag) => tag.toLowerCase()),
          )}::text[]`
        : NEVER,
    )
  }
  const mode = f.mode?.trim()
  if (mode && mode !== 'all') {
    clauses.push(
      hasNul(mode) ? NEVER : `lower(e.mode) = ${push(sql, mode.toLowerCase())}`,
    )
  }
  const artist = f.artist?.trim()
  if (artist && artist !== 'all') {
    // The merged-artists rule, not the union: the sidecar *replaces* the
    // record's artists when it carries any (mergeArtists), so an artist only
    // on the record must stop matching once a sidecar exists. artist_names
    // are stored lowercased on both tables.
    clauses.push(
      hasNul(artist)
        ? NEVER
        : `${push(sql, artist.toLowerCase())} = any(
         case when x.artists is not null and jsonb_array_length(x.artists) > 0
           then x.artist_names else e.artist_names end)`,
    )
  }
  const location = f.location?.trim()
  if (location && location !== 'all') {
    // Substring over locations_text — the locationText fields folded in JS
    // at write time, one array entry per field so a match cannot straddle a
    // field boundary. Folding happens in JS on BOTH sides (the pattern here,
    // the column at write) because SQL lower() folds only what the database
    // locale folds — ASCII under Neon's default C-ish locale — and a
    // 'malmö' filter must match 'Malmö'.
    clauses.push(
      hasNul(location)
        ? NEVER
        : `exists (
         select 1 from unnest(e.locations_text) as loc_text
         where loc_text like ${push(sql, likeContains(location.toLowerCase()))} escape '\\'
       )`,
    )
  }
  if (hasGeoCoords(f)) {
    const radiusKm = effectiveRadiusKm(f)
    // Candidate narrowing through the GIN'd grid cells when the radius is
    // narrow enough for the grid to help (the cells cover a superset of the
    // circle by construction, see geo.ts) — then the exact
    // haversine, in SQL. least(1, …) clamps the float
    // noise that can push the half-chord a hair past 1 at antipodal points,
    // where pg's asin errors and JS's returns NaN (a non-match either way).
    //
    // The CASE forces the evaluation order a WHERE's AND chain does not
    // promise: the grammar check runs before the casts, so 'abc' never
    // reaches one. The grammar's bounded digit counts (see FINITE_NUMBER_RE)
    // guarantee every accepted string casts to float8 without overflow or
    // underflow, so passing the WHEN is passing the cast.
    const lat = push(sql, f.lat)
    const lng = push(sql, f.lng)
    const radius = push(sql, radiusKm)
    const numeric = push(sql, FINITE_NUMBER_RE)
    const exact = `exists (
      select 1 from jsonb_array_elements(e.locations) as loc
      where case when (loc->>'latitude') ~ ${numeric}
                  and (loc->>'longitude') ~ ${numeric}
        then ${locDistanceKmSql(lat, lng)} <= ${radius}::float8
        else false end
    )`
    const cells = geoCoveringCells(f.lat, f.lng, radiusKm)
    // geo_cells is derived from the same locationCoords gate the haversine
    // applies, so a row with no cells can never satisfy it — the <> '{}'
    // narrowing lets the wide-radius path (no covering cells) skip the
    // jsonb expansion for the coordinate-less majority of rows.
    clauses.push(
      cells
        ? `(e.geo_cells && ${push(sql, cells)}::text[] and ${exact})`
        : `(e.geo_cells <> '{}' and ${exact})`,
    )
  }
  return clauses
}

function whereSql(clauses: string[]): string {
  return clauses.length ? `where ${clauses.join('\n  and ')}` : ''
}

// decodeCursor admits any finite t, but the clamp has to be tighter than
// Date's ±8.64e15: toISOString renders years outside 0001–9999 in the
// expanded '+011476-…'/'-000001-…' form, which Postgres rejects — so a
// hand-crafted cursor past the 4-digit-year range must clamp to the matching
// sentinel instead of aborting the statement. Stored rows can't be past
// these bounds either (tsOrNull
// nulls expanded-year timestamps at write), so the clamp loses no real row.
const MAX_PG_ISO_MS = Date.parse('9999-12-31T23:59:59.999Z')
const MIN_PG_ISO_MS = Date.parse('0001-01-01T00:00:00.000Z')

function cursorTs(t: number): string {
  if (t > MAX_PG_ISO_MS) return 'infinity'
  if (t < MIN_PG_ISO_MS) return '-infinity'
  return new Date(t).toISOString()
}

// Keyset resume: strictly after the cursor's (bucket, t, uri) in feed order.
// The bucket is recomputed from the cursor's own pinned clock (the caller
// passes cursor.nowMs as nowMs), the same derivation decodeCursor applies.
function cursorClause(after: FeedCursor, now: string, sql: SqlParams): string {
  const bucket = push(sql, after.bucket)
  const ts = push(sql, cursorTs(after.t))
  const uri = push(sql, stripNulParam(after.uri))
  const b = bucketSql(now)
  return `(${b} > ${bucket}
    or (${b} = ${bucket}
        and (${SORT_TS} > ${ts}::timestamptz
             or (${SORT_TS} = ${ts}::timestamptz
                 and e.uri collate "C" > ${uri}))))`
}

// One keyset page in feed order: the given clauses plus the cursor resume,
// one row past `limit` to prove (or disprove) a next page without a second
// query. The next cursor comes from the window's last sort key, not the last
// hydrated event: a row whose payload failed hydration still consumes its
// slot, so the next page must resume past it.
async function keysetEventsPage(
  db: DbConn,
  sql: SqlParams,
  clauses: string[],
  opts: { cursor?: string | null; limit?: number },
  now: string,
  nowMs: number,
): Promise<{ events: CardEvent[]; nextCursor: string | null }> {
  const after = decodeCursor(opts.cursor)
  const limit = clampLimit(opts.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)
  const pageClauses = after
    ? [...clauses, cursorClause(after, now, sql)]
    : clauses
  const { rows } = await db.query<EventQueryRow & FeedRowKey>(
    cardWindowSql(
      `, ${SORT_T_MS} as t_ms, e.uri`,
      pageClauses,
      feedOrderSql(now),
      String(limit + 1),
    ),
    sql.params,
  )
  const hasMore = rows.length > limit
  const window = rows.slice(0, limit)
  const last = window.at(-1)
  return {
    events: rowEvents(window),
    nextCursor:
      hasMore && last ? cursorOfFeedKey(feedKeyOf(last), nowMs) : null,
  }
}

// --- feed ------------------------------------------------------------------

export async function pgCountEvents(
  db: DbConn,
  cutoffMs: number,
): Promise<number> {
  const sql: SqlParams = { params: [] }
  const { rows } = await db.query<{ count: number }>(
    `select count(*)::int as count from events e
     where ${horizonClause(sql, cutoffMs)}`,
    sql.params,
  )
  return rows[0]?.count ?? 0
}

export async function pgLoadModes(
  db: DbConn,
  cutoffMs: number,
): Promise<string[]> {
  const sql: SqlParams = { params: [] }
  const { rows } = await db.query<{ mode: string }>(
    `select distinct mode from events e
     where mode is not null and ${horizonClause(sql, cutoffMs)}
     order by mode`,
    sql.params,
  )
  return rows.map((r) => r.mode)
}

// One page of the feed, every filter answered by the one WHERE clause the
// count below shares — so `matched` is the match count, never a floor, and
// there is no "not servable" null: SQL has no index-mid-backfill state.
export async function pgLoadFeedPage(
  db: DbConn,
  filters: EventFilters,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
  cutoffMs: number,
): Promise<FeedPage> {
  const wantSummary = !opts.cursor

  const sql: SqlParams = { params: [] }
  const clauses = [...filterClauses(filters, sql), horizonClause(sql, cutoffMs)]
  // Snapshot for the count before the page-only params (pinned clock,
  // cursor) join the builder: the count re-runs the IDENTICAL clause text
  // without the cursor, so every page of a scroll session reports the same
  // (current) count — one clause build, so the two cannot drift apart. The
  // extras join can never change a count (event_extras is keyed (did, rkey):
  // at most one row), so it is paid only when a clause references the
  // sidecar alias.
  const countParams = [...sql.params]
  const countJoin = clauses.some((c) => c.includes('x.')) ? EXTRAS_JOIN : ''
  const countQuery = db.query<{ count: number }>(
    `select count(*)::int as count
     from events e ${countJoin}
     ${whereSql(clauses)}`,
    countParams,
  )

  const now = push(sql, new Date(nowMs).toISOString())
  const pageQuery = keysetEventsPage(db, sql, clauses, opts, now, nowMs)

  // Summary fields ride the first page only — fetchEvents discards them on
  // cursor pages.
  const [page, count, total, modes] = await Promise.all([
    pageQuery,
    countQuery,
    wantSummary ? pgCountEvents(db, cutoffMs) : 0,
    wantSummary ? pgLoadModes(db, cutoffMs) : ([] as string[]),
  ])

  return {
    ...page,
    matched: count.rows[0]?.count ?? 0,
    matchedExact: true,
    total,
    modes,
  }
}

// One page of a single repo's events, same order and cursor as the feed.
export async function pgLoadVenueEventsPage(
  db: DbConn,
  did: string,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
  cutoffMs: number,
): Promise<VenueEventsPage> {
  const target = did.trim()
  if (!target || hasNul(target)) {
    return { events: [], nextCursor: null, matched: 0 }
  }

  const sql: SqlParams = { params: [] }
  const clauses = [`e.did = ${push(sql, target)}`, horizonClause(sql, cutoffMs)]
  const countParams = [...sql.params]
  const countQuery = db.query<{ count: number }>(
    `select count(*)::int as count from events e ${whereSql(clauses)}`,
    countParams,
  )
  const now = push(sql, new Date(nowMs).toISOString())
  const pageQuery = keysetEventsPage(db, sql, clauses, opts, now, nowMs)
  const [page, count] = await Promise.all([pageQuery, countQuery])
  return { ...page, matched: count.rows[0]?.count ?? 0 }
}

// --- map -------------------------------------------------------------------

// Whether an event has a coordinate the map can render: isPlottable's rule
// (lib/map/points.ts) in SQL, so the plottable count needs no payloads. The
// geo_cells check spares the jsonb expansion on the coordinate-less majority
// (see the geo clause in filterClauses), and the CASE runs the grammar check
// before the casts for the same reason it does there.
function plottableSql(sql: SqlParams): string {
  return `(e.geo_cells <> '{}' and exists (
    select 1 from jsonb_array_elements(e.locations) as loc
    where ${locUsableSql(sql)}
  ))`
}

// Distance in km from a point to the jsonb location `loc`, whose coordinates the
// caller has already checked. least(1, …) clamps the float noise that can push
// the half-chord a hair past 1 at antipodal points, where pg's asin errors.
function locDistanceKmSql(lat: string, lng: string): string {
  return `2 * ${EARTH_RADIUS_KM} * asin(least(1::float8, sqrt(
      power(sin(radians((loc->>'latitude')::float8 - ${lat}::float8) / 2), 2)
    + cos(radians(${lat}::float8))
    * cos(radians((loc->>'latitude')::float8))
    * power(sin(radians((loc->>'longitude')::float8 - ${lng}::float8) / 2), 2)
  )))`
}

// Whether the jsonb location `loc` holds coordinates a map could plot.
function locUsableSql(sql: SqlParams): string {
  const numeric = push(sql, FINITE_NUMBER_RE)
  const lat = `(loc->>'latitude')::float8`
  const lng = `(loc->>'longitude')::float8`
  return `case when (loc->>'latitude') ~ ${numeric}
                and (loc->>'longitude') ~ ${numeric}
      then abs(${lat}) <= 90 and abs(${lng}) <= 180
       and not (${lat} = 0 and ${lng} = 0)
      else false end`
}

export type MapEventsRead = {
  // Every plottable match in feed order, without their bulk.
  events: LeanEvent[]
  // Over the whole match set, not just `events`.
  matched: number
  plottable: number
}

// The map's read. Only the rows it can plot leave the database. The extras
// join is paid only when the artist filter needs it, since nothing on a pin
// reads the sidecar. `dids`, when given, limits every count and row to those
// repos.
export async function pgLoadMapEvents(
  db: DbConn,
  filters: EventFilters,
  nowMs: number,
  cutoffMs: number,
  dids?: string[],
): Promise<MapEventsRead> {
  const sql: SqlParams = { params: [] }
  const clauses = [...filterClauses(filters, sql), horizonClause(sql, cutoffMs)]
  if (dids) clauses.push(`e.did = any(${push(sql, cleanDids(dids))}::text[])`)
  const join = clauses.some((c) => c.includes('x.')) ? EXTRAS_JOIN : ''
  const plottable = plottableSql(sql)
  const countParams = [...sql.params]
  const counts = db.query<{ matched: number; plottable: number }>(
    `select count(*)::int as matched,
            count(*) filter (where ${plottable})::int as plottable
     from events e ${join}
     ${whereSql(clauses)}`,
    countParams,
  )
  const now = push(sql, new Date(nowMs).toISOString())
  const page = db.query<EventQueryRow>(
    `select ${LEAN_PAYLOAD}, ${extrasColumns(false)}
     from events e ${join}
     ${whereSql([...clauses, plottable])}
     order by ${feedOrderSql(now)}`,
    sql.params,
  )
  const [{ rows }, count] = await Promise.all([page, counts])
  return {
    events: rowEvents(rows),
    matched: count.rows[0]?.matched ?? 0,
    plottable: count.rows[0]?.plottable ?? 0,
  }
}

// Whether any of these repos has an event the map could plot, with no filter
// applied.
export async function pgHasPlottableEvents(
  db: DbConn,
  dids: string[],
  cutoffMs: number,
): Promise<boolean> {
  const wanted = cleanDids(dids)
  if (!wanted.length) return false
  const sql: SqlParams = { params: [] }
  const didsParam = push(sql, wanted)
  const horizon = horizonClause(sql, cutoffMs)
  const { rows } = await db.query<{ found: boolean }>(
    `select exists (
       select 1 from events e
       where e.did = any(${didsParam}::text[])
         and ${horizon}
         and ${plottableSql(sql)}
     ) as found`,
    sql.params,
  )
  return rows[0]?.found ?? false
}

// --- search and facet candidates -------------------------------------------

// Latest-first, with undated events sorting as later than any date. This is not
// feed order: it only decides which rows a capped scan keeps.
const LATEST_FIRST = `order by ${SORT_TS} desc, e.uri collate "C" desc`

export async function pgLoadAllEvents(
  db: DbConn,
  cutoffMs: number,
): Promise<VenueEvent[]> {
  const sql: SqlParams = { params: [] }
  const { rows } = await db.query<EventQueryRow>(
    `select ${EVENT_SELECT} from events e ${EXTRAS_JOIN}
     where ${horizonClause(sql, cutoffMs)}
     ${LATEST_FIRST}`,
    sql.params,
  )
  return rowEvents(rows)
}

const LEAN_SELECT = `${LEAN_PAYLOAD}, ${extrasColumns(true)}`

// Bounded candidate set for facet type-ahead lookups. With a query, the
// tsvector narrows (full tokens — no prefix-length truncation to re-verify);
// without one, the browse slice: upcoming events soonest first by the
// orderScore clock, topped up with the most recent past events. Both shapes
// cap the haul before hydrating, so one keystroke never pulls more than
// `cap` events.
export async function pgFacetCandidateEvents(
  db: DbConn,
  q: string,
  cap: number,
  nowMs: number,
  cutoffMs: number,
): Promise<LeanEvent[]> {
  const query = q.trim()
  if (query && unanswerableQuery(query)) return []
  const ts = prefixTsquery(query)
  if (ts) {
    const sql: SqlParams = { params: [] }
    const tsParam = push(sql, ts)
    const capParam = push(sql, cap)
    const { rows } = await db.query<EventQueryRow>(
      `select ${LEAN_SELECT}
       from events e ${EXTRAS_JOIN}
       where e.search @@ to_tsquery('simple', ${tsParam})
         and ${horizonClause(sql, cutoffMs)}
       ${LATEST_FIRST}
       limit ${capParam}`,
      sql.params,
    )
    return rowEvents(rows)
  }
  const now = new Date(nowMs).toISOString()
  // The upcoming slice needs no horizon clause: cutoff <= now always, so
  // ORDER_TS >= now implies it.
  const upcoming = await db.query<EventQueryRow>(
    `select ${LEAN_SELECT}
     from events e ${EXTRAS_JOIN}
     where ${ORDER_TS} >= $1::timestamptz
     order by ${ORDER_TS}, e.uri collate "C"
     limit $2`,
    [now, cap],
  )
  const need = cap - upcoming.rows.length
  if (need <= 0) return rowEvents(upcoming.rows)
  // DESC + LIMIT selects the most recent past events; the reverse restores
  // ascending order, so the slice reads oldest-first like the upcoming half.
  const pastSql: SqlParams = { params: [] }
  const nowParam = push(pastSql, now)
  const needParam = push(pastSql, need)
  const past = await db.query<EventQueryRow>(
    `select ${LEAN_SELECT}
     from events e ${EXTRAS_JOIN}
     where ${ORDER_TS} < ${nowParam}::timestamptz
       and ${horizonClause(pastSql, cutoffMs)}
     order by ${ORDER_TS} desc, e.uri collate "C" desc
     limit ${needParam}`,
    pastSql.params,
  )
  // Two statements, two snapshots: an event whose ORDER_TS crosses `now`
  // between them can appear in both slices. First appearance wins.
  const seen = new Set<string>()
  return rowEvents([...upcoming.rows, ...past.rows.reverse()]).filter((e) => {
    if (seen.has(e.uri)) return false
    seen.add(e.uri)
    return true
  })
}

// --- point lookups ---------------------------------------------------------

type UriRow = EventQueryRow & { uri: string; recovered_cid: string | null }

// Rows for a uri set, returned in the *input* order (SQL's any() has none),
// deduped, misses dropped — the mGet contract. `extras: false` skips the
// extras join for readers that only touch fields the stored record already
// carries. A uri carrying a NUL can never be stored (the writers strip it),
// so it is dropped from the asked set, like any other miss, instead of
// aborting the array parameter.
async function eventRowsByUris(
  db: DbConn,
  uris: string[],
  cutoffMs: number,
  opts: { card?: boolean } = {},
): Promise<UriRow[]> {
  const wanted = [...new Set(uris)].filter((u) => !hasNul(u))
  if (!wanted.length) return []
  const sql: SqlParams = { params: [] }
  const urisParam = push(sql, wanted)
  const { rows } = await db.query<UriRow>(
    `select ${opts.card ? CARD_SELECT : EVENT_SELECT},
            e.uri, e.cid as recovered_cid
     from events e ${EXTRAS_JOIN}
     where e.uri = any(${urisParam}::text[])
       and ${horizonClause(sql, cutoffMs)}`,
    sql.params,
  )
  const byUri = new Map(rows.map((r) => [r.uri, r]))
  const out: UriRow[] = []
  for (const uri of wanted) {
    const row = byUri.get(uri)
    if (row) out.push(row)
  }
  return out
}

// First hit across the candidate uris, with the recovered-cid fill the RSVP
// path (the only cid consumer) needs: the record's own inline cid travels in
// the payload and wins; the cid column (written only by pgSetEventCid) fills
// a backfill gap.
export async function pgLoadEventByUris(
  db: DbConn,
  uris: string[],
  cutoffMs: number,
): Promise<VenueEvent | null> {
  const rows = await eventRowsByUris(db, uris, cutoffMs)
  for (const row of rows) {
    const e = rowEvent(row)
    if (!e) continue
    if (!e.cid && row.recovered_cid) return { ...e, cid: row.recovered_cid }
    return e
  }
  return null
}

export async function pgLoadEventsByUris(
  db: DbConn,
  uris: string[],
  cutoffMs: number,
): Promise<VenueEvent[]> {
  return rowEvents(await eventRowsByUris(db, uris, cutoffMs))
}

export async function pgLoadCardEventsByUris(
  db: DbConn,
  uris: string[],
  cutoffMs: number,
): Promise<CardEvent[]> {
  return rowEvents(await eventRowsByUris(db, uris, cutoffMs, { card: true }))
}

// Which of these URIs the store actually holds, within the serving horizon.
//
// The social activity log's admission gate: an RSVP or post about an event
// the store does not index is dropped rather than parked as a permanently
// unjoinable member in a capacity-bounded log, and the trim prunes members
// whose event has since left. Both questions are existence over a uri set,
// so neither reads a payload — where pgLoadEventsByUris would haul and parse
// every one of them to decide a boolean.
export async function pgExistingEventUris(
  db: DbConn,
  uris: string[],
  cutoffMs: number,
): Promise<Set<string>> {
  const wanted = [...new Set(uris)].filter((u) => !hasNul(u))
  if (!wanted.length) return new Set()
  const sql: SqlParams = { params: [] }
  const urisParam = push(sql, wanted)
  const { rows } = await db.query<{ uri: string }>(
    `select e.uri from events e
     where e.uri = any(${urisParam}::text[])
       and ${horizonClause(sql, cutoffMs)}`,
    sql.params,
  )
  return new Set(rows.map((r) => r.uri))
}

export type EventLocations = Pick<VenueEvent, 'did' | 'locations'>

export type EventIdentityFields = Pick<VenueEvent, 'did' | 'locations' | 'uris'>

// Just the locations of these events, from the real columns, for readers that
// never look at the rest — the name-only label batches (venueEventNames),
// which resolve up to VENUE_NAME_SCAN_CAP events per DID for a whole packs
// screen and must not detoast a payload per row to do it.
export async function pgLoadEventLocationsByUris(
  db: DbConn,
  uris: string[],
  cutoffMs: number,
): Promise<EventLocations[]> {
  const wanted = [...new Set(uris)].filter((u) => !hasNul(u))
  if (!wanted.length) return []
  const sql: SqlParams = { params: [] }
  const urisParam = push(sql, wanted)
  const { rows } = await db.query<EventLocations>(
    `select e.did, e.locations from events e
     where e.uri = any(${urisParam}::text[])
       and ${horizonClause(sql, cutoffMs)}`,
    sql.params,
  )
  return rows
}

// The venue page's identity read (the event-implied name, site, and address —
// see venueEventIdentities): the locations column plus the record's outbound
// links, which live only in the payload jsonb. A single-DID read, so the
// per-row payload detoast the pluck costs is bounded by one repo's cap — the
// label batches above stay on the slim locations read.
//
// Guarded the way the artists pluck below is, not just coalesced: coalesce
// covers a missing key (SQL NULL), while a stored `"uris": null` or non-array
// — the 'older writers, manual repairs' case normalizeStoredEvent exists for
// — is a jsonb value coalesce passes through, and downstream iterates this
// field.
export async function pgLoadEventIdentityByUris(
  db: DbConn,
  uris: string[],
  cutoffMs: number,
): Promise<EventIdentityFields[]> {
  const wanted = [...new Set(uris)].filter((u) => !hasNul(u))
  if (!wanted.length) return []
  const sql: SqlParams = { params: [] }
  const urisParam = push(sql, wanted)
  const { rows } = await db.query<EventIdentityFields>(
    `select e.did, e.locations,
            case when jsonb_typeof(e.payload->'uris') = 'array'
                 then e.payload->'uris'
                 else '[]'::jsonb end as uris
     from events e
     where e.uri = any(${urisParam}::text[])
       and ${horizonClause(sql, cutoffMs)}`,
    sql.params,
  )
  return rows
}

// --- per-repo reads --------------------------------------------------------

function cleanDids(dids: string[]): string[] {
  return [...new Set(dids.map((d) => d.trim()).filter((d) => d && !hasNul(d)))]
}

// Which URIs each of these repos published — did is a real column, so the
// answer is a WHERE rather than the whole-index prefix scan the redis path
// had to do (it had no DID-keyed index).
// Every requested DID gets an entry, empty when it published nothing, and
// `perDidLimit` keeps one URI past the cap so "at the limit" stays
// distinguishable from "over it" (the loadEventUrisByDids contract).
//
// The LIMIT lives inside a LATERAL subquery, applied per did, so an
// aggregator repo's thousands of URIs are bounded in the database instead of
// being materialized, sorted, and shipped just to be truncated here — the
// promise the venue-label batch (VENUE_NAME_SCAN_CAP) is written against.
export async function pgLoadEventUrisByDids(
  db: DbConn,
  dids: string[],
  cutoffMs: number,
  opts: { perDidLimit?: number } = {},
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  const wanted = cleanDids(dids)
  if (!wanted.length) return out
  for (const did of wanted) out.set(did, [])
  const sql: SqlParams = { params: [] }
  const didsParam = push(sql, wanted)
  const horizon = horizonClause(sql, cutoffMs)
  const limitSql =
    opts.perDidLimit === undefined
      ? ''
      : `limit ${push(sql, opts.perDidLimit + 1)}`
  const { rows } = await db.query<{ did: string; uri: string }>(
    `select d.did, own.uri
     from unnest(${didsParam}::text[]) with ordinality as d(did, ord)
     cross join lateral (
       select e.uri, ${SORT_TS} as sort_ts
       from events e
       where e.did = d.did and ${horizon}
       order by ${SORT_TS}, e.uri collate "C"
       ${limitSql}
     ) as own
     order by d.ord, own.sort_ts, own.uri collate "C"`,
    sql.params,
  )
  for (const row of rows) {
    out.get(row.did)?.push(row.uri)
  }
  return out
}

// Each repo's first events in feed order, so a cap drops a repo's furthest-out
// events rather than its upcoming ones. The LIMIT sits inside the LATERAL, so an
// aggregator's history stays in the database.
export async function pgLoadCardEventsByDids(
  db: DbConn,
  dids: string[],
  perDidLimit: number,
  nowMs: number,
  cutoffMs: number,
): Promise<CardEvent[]> {
  const wanted = cleanDids(dids)
  if (!wanted.length) return []
  const sql: SqlParams = { params: [] }
  const didsParam = push(sql, wanted)
  const horizon = horizonClause(sql, cutoffMs)
  const now = push(sql, new Date(nowMs).toISOString())
  const limit = push(sql, perDidLimit)
  const { rows } = await db.query<EventQueryRow>(
    `select own.payload, own.extra_artists, own.extra_venue_name
     from unnest(${didsParam}::text[]) as d(did)
     cross join lateral (
       select ${CARD_SELECT}
       from events e ${EXTRAS_JOIN}
       where e.did = d.did and ${horizon}
       order by ${feedOrderSql(now)}
       limit ${limit}
     ) as own`,
    sql.params,
  )
  return rowEvents(rows)
}

// The For You feed under a filter: the same filter clauses as the public feed,
// narrowed to what the viewer's feed can hold (repos they follow, plus the
// events they saved or friends are at). Not pgLoadCardEventsByDids with the
// filter added, whose per-repo cap would leave a search unable to find anything
// past a venue's soonest few; this caps the matches as a whole instead.
export async function pgLoadCardEventsInScope(
  db: DbConn,
  filters: EventFilters,
  scope: { dids: string[]; uris: string[] },
  limit: number,
  nowMs: number,
  cutoffMs: number,
): Promise<CardEvent[]> {
  const dids = cleanDids(scope.dids)
  const uris = [...new Set(scope.uris)].filter((u) => !hasNul(u))
  if (!dids.length && !uris.length) return []
  const sql: SqlParams = { params: [] }
  const clauses = [...filterClauses(filters, sql), horizonClause(sql, cutoffMs)]
  const didsParam = push(sql, dids)
  const urisParam = push(sql, uris)
  clauses.push(
    `(e.did = any(${didsParam}::text[]) or e.uri = any(${urisParam}::text[]))`,
  )
  const now = push(sql, new Date(nowMs).toISOString())
  const limitParam = push(sql, limit)
  const { rows } = await db.query<EventQueryRow>(
    cardWindowSql('', clauses, feedOrderSql(now), limitParam),
    sql.params,
  )
  return rowEvents(rows)
}

// The tags across everything the For You feed can hold, most common first: the
// same scope as above, uncapped by repo or by page, so it answers for the whole
// feed where the feed's own payload is only each venue's soonest events. Ties
// break by name so the rail doesn't reshuffle between reads.
export async function pgLoadTagsInScope(
  db: DbConn,
  scope: { dids: string[]; uris: string[] },
  limit: number,
  cutoffMs: number,
): Promise<string[]> {
  const dids = cleanDids(scope.dids)
  const uris = [...new Set(scope.uris)].filter((u) => !hasNul(u))
  if (!dids.length && !uris.length) return []
  const sql: SqlParams = { params: [] }
  const horizon = horizonClause(sql, cutoffMs)
  const didsParam = push(sql, dids)
  const urisParam = push(sql, uris)
  const limitParam = push(sql, limit)
  const { rows } = await db.query<{ tag: string }>(
    `select t.tag
     from events e
     cross join lateral unnest(e.tags) as t(tag)
     where ${horizon}
       and (e.did = any(${didsParam}::text[]) or e.uri = any(${urisParam}::text[]))
     group by t.tag
     order by count(distinct e.uri) desc, t.tag
     limit ${limitParam}`,
    sql.params,
  )
  return rows.map((r) => r.tag)
}

// The artists across the same scope, most credited first, for the feed's artist
// picker. By the merged-artists rule, as the artist filter is: a sidecar's lineup
// replaces the record's. Display spelling comes from the JSON, since artist_names
// is lowercased. Folded here rather than in SQL because SQL lower() only folds
// what the database locale does, and the filter's identity is JS's toLowerCase.
export async function pgLoadArtistsInScope(
  db: DbConn,
  scope: { dids: string[]; uris: string[] },
  limit: number,
  cutoffMs: number,
): Promise<string[]> {
  const dids = cleanDids(scope.dids)
  const uris = [...new Set(scope.uris)].filter((u) => !hasNul(u))
  if (!dids.length && !uris.length) return []
  const sql: SqlParams = { params: [] }
  const horizon = horizonClause(sql, cutoffMs)
  const didsParam = push(sql, dids)
  const urisParam = push(sql, uris)
  const { rows } = await db.query<{ name: string; events: number }>(
    `select btrim(a.entry->>'name') as name, count(distinct e.uri)::int as events
     from events e
     ${EXTRAS_JOIN}
     cross join lateral jsonb_array_elements(
       case
         when x.artists is not null and jsonb_array_length(x.artists) > 0
           then x.artists
         when jsonb_typeof(e.payload->'artists') = 'array'
           then e.payload->'artists'
         else '[]'::jsonb
       end) as a(entry)
     where ${horizon}
       and (e.did = any(${didsParam}::text[]) or e.uri = any(${urisParam}::text[]))
       and jsonb_typeof(a.entry->'name') = 'string'
       and btrim(a.entry->>'name') <> ''
     group by 1`,
    sql.params,
  )
  const byName = new Map<string, { name: string; events: number }>()
  for (const { name, events } of rows) {
    const key = name.toLowerCase()
    const found = byName.get(key)
    if (found) found.events += events
    else byName.set(key, { name, events })
  }
  return [...byName.values()]
    .sort((a, b) => b.events - a.events || (a.name < b.name ? -1 : 1))
    .slice(0, limit)
    .map((artist) => artist.name)
}

/**
 * Which of these repos hold a venue sidecar (com.venuecms.event.extras) —
 * the gate the signed-in Follow Suggestions apply, asked about a set rather
 * than over the whole table (VEN-1046).
 *
 * The same `event_extras` membership pgLoadFollowCandidates groups by, so
 * onboarding cannot offer a venue the rail would refuse. Narrowed to the
 * asked DIDs instead of reusing that read, because the caller already knows
 * which publishers it is choosing between — the whole-table version is
 * capped (FOLLOW_CANDIDATE_CAP) and ordered by DID, which over a growing
 * sidecar population would silently answer "no sidecar" for every account
 * past the cap.
 *
 * No serving horizon, matching pgLoadFollowCandidates: the question is
 * whether the account wrote a sidecar at all, not when the events carrying
 * one happen to start.
 */
export async function pgDidsWithExtras(
  db: DbConn,
  dids: string[],
): Promise<Set<string>> {
  const wanted = cleanDids(dids)
  if (!wanted.length) return new Set()
  const sql: SqlParams = { params: [] }
  const didsParam = push(sql, wanted)
  const { rows } = await db.query<{ did: string }>(
    `select distinct did from event_extras
     where did = any(${didsParam}::text[])`,
    sql.params,
  )
  return new Set(rows.map((r) => r.did))
}

export async function pgDidsWithEvents(
  db: DbConn,
  dids: string[],
  cutoffMs: number,
): Promise<Set<string>> {
  const wanted = cleanDids(dids)
  if (!wanted.length) return new Set()
  const sql: SqlParams = { params: [] }
  const didsParam = push(sql, wanted)
  const { rows } = await db.query<{ did: string }>(
    `select distinct did from events e
     where did = any(${didsParam}::text[])
       and ${horizonClause(sql, cutoffMs)}`,
    sql.params,
  )
  return new Set(rows.map((r) => r.did))
}

// --- venue presence --------------------------------------------------------

export async function pgGetVenuePresence(
  db: DbConn,
  did: string,
): Promise<string | null> {
  // Trimmed like every other presence leg (store.ts and the writers all key
  // on did.trim()), so a padded did finds the row they wrote.
  const key = did.trim()
  if (!key || hasNul(key)) return null
  const { rows } = await db.query<{ record: string }>(
    `select record from venue_presence where did = $1`,
    [key],
  )
  return rows[0]?.record ?? null
}

/**
 * Several repos' presence records at once (VEN-1032).
 *
 * The same read as above with `= any($1)` instead of `= $1`, for the same
 * reason pgDidsWithEvents exists beside the single-DID follow gate: the
 * verified tick is asked about every distinct publisher on a page of the
 * feed, and a point read each is one round trip per publisher queued behind
 * the connection gate. A feed composed over the viewer's followed repos has
 * no cap on how many that is.
 *
 * Only the repos that have a record appear in the map, so "claimed" is
 * `map.has(did)` and no caller has to distinguish a missing key from a null
 * value.
 */
export async function pgGetVenuePresences(
  db: DbConn,
  dids: string[],
): Promise<Map<string, string>> {
  const wanted = cleanDids(dids)
  if (!wanted.length) return new Map()
  const sql: SqlParams = { params: [] }
  const didsParam = push(sql, wanted)
  const { rows } = await db.query<{ did: string; record: string }>(
    `select did, record from venue_presence where did = any(${didsParam}::text[])`,
    sql.params,
  )
  return new Map(rows.map((r) => [r.did, r.record]))
}

export type FollowCandidateRow = {
  did: string
  km: number | null
  city: string | null
}

// Every account holding a venue sidecar (com.venuecms.event.extras), nearest
// first when there is a point to measure from. One row per account. A
// venue's distance is its closest usable coordinate across its events, because a
// venue's own record has no coordinates. Its city comes from that same location,
// or a sibling entry on the event, since locality and coordinates often live in
// separate entries. A venue with no located event comes last, with whatever city
// any of its events names.
export async function pgLoadFollowCandidates(
  db: DbConn,
  near: { lat: number; lng: number } | null,
  limit: number,
  cutoffMs: number,
): Promise<FollowCandidateRow[]> {
  const sql: SqlParams = { params: [] }
  const horizon = horizonClause(sql, cutoffMs)
  const locality = `nullif(btrim(loc->>'locality'), '')`
  let nearest = ''
  if (near) {
    const km = locDistanceKmSql(push(sql, near.lat), push(sql, near.lng))
    nearest = `left join lateral (
      select ${km} as km,
        coalesce(${locality}, (
          select nullif(btrim(sibling->>'locality'), '')
          from jsonb_array_elements(e.locations) as sibling
          where nullif(btrim(sibling->>'locality'), '') is not null
          limit 1
        )) as city
      from events e
      cross join lateral jsonb_array_elements(e.locations) as loc
      where e.did = p.did and ${horizon} and e.geo_cells <> '{}'
        and ${locUsableSql(sql)}
      order by km, e.uri
      limit 1
    ) as nearest on true`
  }
  const limitParam = push(sql, limit)
  const { rows } = await db.query<{
    did: string
    km: number | string | null
    city: string | null
  }>(
    `select p.did,
       ${near ? 'nearest.km' : 'null::float8'} as km,
       ${near ? 'coalesce(nearest.city, named.city)' : 'named.city'} as city
     from (select did from event_extras group by did) as p
     ${nearest}
     left join lateral (
       select ${locality} as city
       from events e
       cross join lateral jsonb_array_elements(e.locations) as loc
       where e.did = p.did and ${horizon} and ${locality} is not null
       order by e.uri
       limit 1
     ) as named on true
     order by ${near ? 'nearest.km asc nulls last,' : ''} p.did
     limit ${limitParam}`,
    sql.params,
  )
  return rows.map((row) => ({
    did: row.did,
    km: row.km === null ? null : Number(row.km),
    city: row.city,
  }))
}

// --- pipeline state ---------------------------------------------------------
// The scheduling state the ingest pipeline runs on — the replay cursor
// (meta), repo resolution/rev stamps, sync times, and the known-repo set —
// all read from Postgres, where the writes land. The row mapping narrows
// field-by-field (the parseRepoState rule), so a null column can never leak
// into the optional-field contract, and an absent row answers as the empty
// state rather than as an error.

export async function pgGetMeta(
  db: DbConn,
  field: string,
): Promise<string | null> {
  const { rows } = await db.query<{ value: string }>(
    `select value from meta where field = $1`,
    [field],
  )
  return rows[0]?.value ?? null
}

type RepoStateRow = {
  did: string
  pds: string | null
  // bigint comes back as text from pg, as a number from PGlite.
  pds_at_ms: string | number | null
  rev: string | null
  gen: number | null
  presence_failed: boolean
}

function repoStateOfRow(row: RepoStateRow): RepoState {
  const state: RepoState = {}
  if (row.pds) state.pds = row.pds
  const pdsAt = row.pds_at_ms === null ? NaN : Number(row.pds_at_ms)
  if (Number.isFinite(pdsAt)) state.pdsAt = pdsAt
  if (row.rev) state.rev = row.rev
  if (typeof row.gen === 'number' && Number.isFinite(row.gen)) {
    state.gen = row.gen
  }
  if (row.presence_failed) state.presenceFailed = true
  return state
}

const REPO_STATE_COLUMNS = `did, pds, pds_at_ms, rev, gen, presence_failed`

export async function pgGetRepoState(
  db: DbConn,
  did: string,
): Promise<RepoState> {
  const key = did.trim()
  if (!key || hasNul(key)) return {}
  const { rows } = await db.query<RepoStateRow>(
    `select ${REPO_STATE_COLUMNS} from repo_state where did = $1`,
    [key],
  )
  return rows[0] ? repoStateOfRow(rows[0]) : {}
}

export async function pgGetRepoStates(
  db: DbConn,
  dids: string[],
): Promise<Record<string, RepoState>> {
  const keys = cleanDids(dids)
  if (!keys.length) return {}
  const { rows } = await db.query<RepoStateRow>(
    `select ${REPO_STATE_COLUMNS} from repo_state where did = any($1)`,
    [keys],
  )
  const out: Record<string, RepoState> = {}
  for (const row of rows) out[row.did] = repoStateOfRow(row)
  return out
}

export async function pgKnownRepos(db: DbConn): Promise<string[]> {
  const { rows } = await db.query<{ did: string }>(`select did from repo_state`)
  return rows.map((r) => r.did)
}

// The repos one sweep could pick: the stalest `limit` due ones plus the seeds,
// which win batch slots whatever their age. selectReposToSync then decides, so
// this only has to guarantee its answer is in here. repo_state grows with
// network-wide discovery and the sweep runs every few minutes, so reading all
// of it per sweep would be a transfer cost that scales with the whole network.
export async function pgRepoSweepCandidates(
  db: DbConn,
  seeds: string[],
  dueBeforeMs: number,
  limit: number,
): Promise<{ did: string; syncedAtMs?: number }[]> {
  const { rows } = await db.query<{
    did: string
    synced_at_ms: string | number | null
  }>(
    `(select did, synced_at_ms from repo_state
      where synced_at_ms is null or synced_at_ms <= $1
      order by coalesce(synced_at_ms, 0), did
      limit $2)
     union
     select did, synced_at_ms from repo_state where did = any($3::text[])`,
    [dueBeforeMs, Math.max(0, limit), seeds],
  )
  return rows.map((row) => {
    const ms = row.synced_at_ms === null ? NaN : Number(row.synced_at_ms)
    return Number.isFinite(ms)
      ? { did: row.did, syncedAtMs: ms }
      : { did: row.did }
  })
}

export async function pgRepoSyncTimes(
  db: DbConn,
): Promise<Record<string, number>> {
  const { rows } = await db.query<{
    did: string
    synced_at_ms: string | number
  }>(`select did, synced_at_ms from repo_state where synced_at_ms is not null`)
  const out: Record<string, number> = {}
  for (const row of rows) {
    const ms = Number(row.synced_at_ms)
    if (Number.isFinite(ms)) out[row.did] = ms
  }
  return out
}
