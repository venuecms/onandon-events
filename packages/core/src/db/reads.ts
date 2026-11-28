// Each function takes the DbClient rather than resolving it, so the PGlite tests
// drive the identical SQL. Pure module: no pg import, no env reads.

import {
  EARTH_RADIUS_KM,
  FINITE_NUMBER_RE,
  effectiveRadiusKm,
  hasGeoCoords,
} from '../events/filter.ts'
import { geoCoveringCells } from '../events/geo.ts'
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  clampLimit,
  cursorOfFeedKey,
  decodeCursor,
} from '../events/page.ts'
import {
  mergeExtras,
  normalizeStoredEvent,
  toArtists,
} from '../events/parse.ts'
import { queryTokens } from '../events/text.ts'
import { orderTsSql } from './schema.ts'
import type { DbClient } from './schema.ts'
import type { FeedCursor, FeedKey } from '../events/page.ts'
import type { FeedPage, RepoState, VenueEventsPage } from '../events/store.ts'
import { CARD_EVENT_OMITS, LEAN_EVENT_OMITS } from '../events/types.ts'
import type {
  CardEvent,
  EventExtras,
  EventFilters,
  LeanEvent,
  VenueEvent,
} from '../events/types.ts'

// One helper rather than a literal: a reader whose select omits a column *name*
// reads it as undefined and silently drops that half of the sidecar.
function extrasColumns(joined: boolean): string {
  const col = (name: string) => (joined ? `x.${name}` : 'null')
  return `${col('artists')} as extra_artists, ${col('venue_name')} as extra_venue_name`
}

// The join cannot fan out: event_extras is keyed (did, rkey).
const EVENT_SELECT = `e.payload, ${extrasColumns(true)}`
const EXTRAS_JOIN = `left join event_extras x on x.did = e.did and x.rkey = e.rkey`

// The column is what crosses the wire, so this is the cut that saves transfer;
// dropping the fields in JS would not.
const LEAN_PAYLOAD = `(e.payload - '{${LEAN_EVENT_OMITS.join(',')}}'::text[]) as payload`

const CARD_PAYLOAD = `(e.payload - '{${CARD_EVENT_OMITS.join(',')}}'::text[]) as payload`
const CARD_SELECT = `${CARD_PAYLOAD}, ${extrasColumns(true)}`

// Window on the sort key alone, then read only those payloads: selecting it
// beside the ORDER BY detoasts every match before the sort (82ms against 18ms).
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

// Defence against a hand-repaired row — nothing writes a payload that fails this.
function rowEvent(row: EventQueryRow): VenueEvent | null {
  const payload = row.payload
  if (!payload || typeof payload !== 'object') return null
  const e = payload as VenueEvent
  if (typeof e.uri !== 'string' || typeof e.name !== 'string') return null
  return mergeExtras(normalizeStoredEvent(e), rowExtras(row))
}

// A row with no sidecar joins as all-nulls, which reads as absent, not empty.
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

// Feed order, matching keyOf/compareKeys in events/page.ts. The uri tiebreak
// collates "C" so it agrees with the JS code-unit compare.
const SORT_TS = `coalesce(e.starts_at, 'infinity'::timestamptz)`

function bucketSql(now: string): string {
  return `(case when e.starts_at is not null and e.starts_at < ${now}::timestamptz then 1 else 0 end)`
}

function feedOrderSql(now: string): string {
  return `${bucketSql(now)}, ${SORT_TS}, e.uri collate "C"`
}

// The store's by-time clock, NOT the feed's SORT_TS: it reads an undated event
// by createdAt and keeps a live multi-day event current by endsAt.
const ORDER_TS = orderTsSql('e')

// Between sweeps the store still holds rows past the cutoff, so every reader
// imposes the horizon in SQL — a stalled sweep must not turn retention off.
function horizonClause(sql: SqlParams, cutoffMs: number): string {
  return `${ORDER_TS} >= ${push(sql, new Date(cutoffMs).toISOString())}::timestamptz`
}

// One definition of the upcoming floor, so the legs that promise each other
// "the same floor" cannot drift. Empty for a caller with none (the RSS feed).
function sinceClause(sql: SqlParams, sinceMs: number | undefined): string {
  if (sinceMs === undefined) return ''
  return `and ${SORT_TS} >= ${push(sql, new Date(sinceMs).toISOString())}::timestamptz`
}

// Cast to float8 only at the end: an integer millisecond count is exact there,
// where multiplying a float8 epoch could break the cursor's equality resume.
const SORT_T_MS = `(extract(epoch from e.starts_at) * 1000)::float8`

type FeedRowKey = { t_ms: number | null; uri: string }

function feedKeyOf(row: FeedRowKey): FeedKey {
  return {
    t: row.t_ms === null ? Number.POSITIVE_INFINITY : Number(row.t_ms),
    uri: row.uri,
  }
}

// push() appends a parameter and returns its placeholder, so clause text and
// parameter positions cannot drift apart.
type SqlParams = { params: unknown[] }

function push(sql: SqlParams, value: unknown): string {
  sql.params.push(value)
  return `$${sql.params.length}`
}

// JS `includes` has no wildcards, so the LIKE pattern escapes what LIKE would
// otherwise interpret.
function likeContains(value: string): string {
  return `%${value.replaceAll(/[\\%_]/g, '\\$&')}%`
}

// Postgres rejects a parameter carrying U+0000 and the write path strips NULs,
// so such a filter can never match. Answered as no-match rather than aborting.
function hasNul(value: string): boolean {
  return value.includes('\u0000')
}

function stripNulParam(value: string): string {
  return value.replaceAll('\u0000', '')
}

// A WHERE arm that matches nothing — the no-match verdict above.
const NEVER = 'false'

// tsquery lexemes cap at 2046 bytes and to_tsquery *errors* past it; a token
// that long can match nothing anyway. Tokens are [a-z0-9]+, so bytes = chars.
const MAX_TSQUERY_TOKEN = 2046

function unanswerableQuery(q: string): boolean {
  return queryTokens(q).some((t) => t.length > MAX_TSQUERY_TOKEN)
}

// Null for a query with no usable tokens, which matches everything.
function prefixTsquery(q: string): string | null {
  const tokens = queryTokens(q)
  if (!tokens.length) return null
  return tokens.map((t) => `${t}:*`).join(' & ')
}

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
    // tags are stored lowercased (facet identity) and the filter compares the
    // same way.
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
    // record's artists when it carries any, so an artist only on the record
    // stops matching.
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
    // One array entry per field, so a match cannot straddle a field boundary.
    // Folded in JS on both sides: SQL lower() folds only ASCII under Neon's
    // locale.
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
    // least(1, …) clamps the float noise that can push the half-chord past 1 at
    // antipodal points, where pg's asin errors and JS's returns NaN. The CASE
    // forces an evaluation order a WHERE's AND chain does not promise: the
    // grammar check runs before the casts.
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
    // geo_cells is derived from the same coordinate gate the haversine applies,
    // so the <> '{}' narrowing skips the jsonb expansion for coordinate-less
    // rows.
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

// Tighter than Date's ±8.64e15: toISOString renders years outside 0001–9999 in
// an expanded form Postgres rejects, so a hand-crafted cursor clamps instead.
const MAX_PG_ISO_MS = Date.parse('9999-12-31T23:59:59.999Z')
const MIN_PG_ISO_MS = Date.parse('0001-01-01T00:00:00.000Z')

function cursorTs(t: number): string {
  if (t > MAX_PG_ISO_MS) return 'infinity'
  if (t < MIN_PG_ISO_MS) return '-infinity'
  return new Date(t).toISOString()
}

// Keyset resume: strictly after the cursor's (bucket, t, uri), with the bucket
// recomputed from the cursor's own pinned clock.
function cursorClause(after: FeedCursor, now: string, sql: SqlParams): string {
  const bucket = push(sql, after.bucket)
  const b = bucketSql(now)
  return `(${b} > ${bucket}
    or (${b} = ${bucket}
        and ${resumeArm(after, '>', sql)}))`
}

// The inner arm every keyset resume shares, so the sort key is written once —
// including the byte-order uri tiebreak migration 7's index collation must
// match.
function resumeArm(after: FeedCursor, dir: '>' | '<', sql: SqlParams): string {
  const ts = push(sql, cursorTs(after.t))
  const uri = push(sql, stripNulParam(after.uri))
  return `(${SORT_TS} ${dir} ${ts}::timestamptz
    or (${SORT_TS} = ${ts}::timestamptz and e.uri collate "C" ${dir} ${uri}))`
}

async function keysetEventsPage(
  db: DbClient,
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
  return keysetWindow(db, sql, pageClauses, feedOrderSql(now), limit, nowMs)
}

// One row past `limit` proves a next page without a second query. The cursor is
// minted from the last sort key, so a failed hydration still consumes its slot.
async function keysetWindow(
  db: DbClient,
  sql: SqlParams,
  clauses: string[],
  order: string,
  limit: number,
  nowMs: number,
): Promise<{ events: CardEvent[]; nextCursor: string | null }> {
  const { rows } = await db.query<EventQueryRow & FeedRowKey>(
    cardWindowSql(
      `, ${SORT_T_MS} as t_ms, e.uri`,
      clauses,
      order,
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

export async function pgCountEvents(
  db: DbClient,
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
  db: DbClient,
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

// One WHERE clause, shared with the count below, so `matched` is the match
// count and never a floor.
export async function pgLoadFeedPage(
  db: DbClient,
  filters: EventFilters,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
  cutoffMs: number,
): Promise<FeedPage> {
  const wantSummary = !opts.cursor

  const sql: SqlParams = { params: [] }
  const clauses = [...filterClauses(filters, sql), horizonClause(sql, cutoffMs)]
  // Snapshotted before the page-only params join the builder: the count re-runs
  // the identical clause text without the cursor, so every page reports the
  // same one.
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

export async function pgLoadVenueEventsPage(
  db: DbClient,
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

// isPlottable's rule in SQL, so the plottable count needs no payloads. The CASE
// runs the grammar check before the casts.
function plottableSql(sql: SqlParams): string {
  return `(e.geo_cells <> '{}' and exists (
    select 1 from jsonb_array_elements(e.locations) as loc
    where ${locUsableSql(sql)}
  ))`
}

// least(1, …) clamps the float noise that can push the half-chord past 1, where
// pg's asin errors.
function locDistanceKmSql(lat: string, lng: string): string {
  return `2 * ${EARTH_RADIUS_KM} * asin(least(1::float8, sqrt(
      power(sin(radians((loc->>'latitude')::float8 - ${lat}::float8) / 2), 2)
    + cos(radians(${lat}::float8))
    * cos(radians((loc->>'latitude')::float8))
    * power(sin(radians((loc->>'longitude')::float8 - ${lng}::float8) / 2), 2)
  )))`
}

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
  events: LeanEvent[]
  // Over the whole match set, not just `events`.
  matched: number
  plottable: number
}

// Only the rows it can plot leave the database, and the extras join is paid
// only when the artist filter needs it.
export async function pgLoadMapEvents(
  db: DbClient,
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

export async function pgHasPlottableEvents(
  db: DbClient,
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

// Not feed order: it only decides which rows a capped scan keeps.
const LATEST_FIRST = `order by ${SORT_TS} desc, e.uri collate "C" desc`

export async function pgLoadAllEvents(
  db: DbClient,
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

// Both halves cap the haul before hydrating, so one keystroke never pulls more
// than `cap` events.
export async function pgFacetCandidateEvents(
  db: DbClient,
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
  // The upcoming slice needs no horizon clause: cutoff <= now always.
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
  // DESC + LIMIT selects the most recent past; the reverse restores ascending
  // order.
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

type UriRow = EventQueryRow & { uri: string; recovered_cid: string | null }

// Input order (SQL's any() has none), deduped, misses dropped — the mGet
// contract. A uri carrying a NUL is dropped like any other miss.
async function eventRowsByUris(
  db: DbClient,
  uris: string[],
  cutoffMs: number,
  opts: { card?: boolean; sinceMs?: number } = {},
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
       and ${horizonClause(sql, cutoffMs)} ${sinceClause(sql, opts.sinceMs)}`,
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

// The record's own inline cid travels in the payload and wins; the cid column
// fills a backfill gap.
export async function pgLoadEventByUris(
  db: DbClient,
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
  db: DbClient,
  uris: string[],
  cutoffMs: number,
): Promise<VenueEvent[]> {
  return rowEvents(await eventRowsByUris(db, uris, cutoffMs))
}

export async function pgLoadCardEventsByUris(
  db: DbClient,
  uris: string[],
  cutoffMs: number,
  opts: { sinceMs?: number } = {},
): Promise<CardEvent[]> {
  return rowEvents(
    await eventRowsByUris(db, uris, cutoffMs, { card: true, ...opts }),
  )
}

// Existence over a uri set, so neither caller reads a payload —
// pgLoadEventsByUris would parse every one of them to decide a boolean.
export async function pgExistingEventUris(
  db: DbClient,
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

// Locations from the real columns: the label batches resolve up to
// VENUE_NAME_SCAN_CAP events per DID and must not detoast a payload per row.
export async function pgLoadEventLocationsByUris(
  db: DbClient,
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

// A single-DID read, so the per-row payload detoast the pluck costs is bounded
// by one repo's cap. Guarded rather than merely coalesced: a stored `"uris":
// null` is a jsonb value coalesce passes through, and downstream iterates this
// field.
export async function pgLoadEventIdentityByUris(
  db: DbClient,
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

function cleanDids(dids: string[]): string[] {
  return [...new Set(dids.map((d) => d.trim()).filter((d) => d && !hasNul(d)))]
}

// Every requested DID gets an entry, empty when it published nothing, and
// `perDidLimit` keeps one URI past the cap so "at" stays distinct from "over".
// The LIMIT lives inside a LATERAL subquery, applied per did, so an
// aggregator's thousands of URIs are bounded in the database rather than
// shipped and truncated.
export async function pgLoadEventUrisByDids(
  db: DbClient,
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

// Each repo's first events in feed order, so a cap drops its furthest-out
// events rather than its upcoming ones. The LIMIT sits inside the LATERAL.
export async function pgLoadCardEventsByDids(
  db: DbClient,
  dids: string[],
  perDidLimit: number,
  nowMs: number,
  cutoffMs: number,
  opts: { sinceMs?: number } = {},
): Promise<CardEvent[]> {
  const wanted = cleanDids(dids)
  if (!wanted.length) return []
  const sql: SqlParams = { params: [] }
  const didsParam = push(sql, wanted)
  const horizon = horizonClause(sql, cutoffMs)
  const since = sinceClause(sql, opts.sinceMs)
  const now = push(sql, new Date(nowMs).toISOString())
  const limit = push(sql, perDidLimit)
  const { rows } = await db.query<EventQueryRow>(
    `select own.payload, own.extra_artists, own.extra_venue_name
     from unnest(${didsParam}::text[]) as d(did)
     cross join lateral (
       select ${CARD_SELECT}
       from events e ${EXTRAS_JOIN}
       where e.did = d.did and ${horizon} ${since}
       order by ${feedOrderSql(now)}
       limit ${limit}
     ) as own`,
    sql.params,
  )
  return rowEvents(rows)
}

// Not pgLoadCardEventsByDids with the filter added, whose per-repo cap would
// hide matches past a venue's soonest few; this caps the matches as a whole.
export async function pgLoadCardEventsInScope(
  db: DbClient,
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

// The reverse of feed order, because paging "earlier" walks backwards from now.
// Undated events never qualify (SORT_TS coalesces them to 'infinity'). The
// cursor's pinned clock keeps every page comparing against the same `now`, so
// an event whose start passes mid-session cannot appear twice or vanish.
export async function pgLoadEarlierCardEventsInScope(
  db: DbClient,
  scope: { dids: string[]; uris: string[] },
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
  cutoffMs: number,
): Promise<{ events: CardEvent[]; nextCursor: string | null }> {
  const dids = cleanDids(scope.dids)
  const uris = [...new Set(scope.uris)].filter((u) => !hasNul(u))
  if (!dids.length && !uris.length) return { events: [], nextCursor: null }
  const sql: SqlParams = { params: [] }
  const clauses = [horizonClause(sql, cutoffMs)]
  const didsParam = push(sql, dids)
  const urisParam = push(sql, uris)
  clauses.push(
    `(e.did = any(${didsParam}::text[]) or e.uri = any(${urisParam}::text[]))`,
  )
  const now = push(sql, new Date(nowMs).toISOString())
  clauses.push(`${SORT_TS} < ${now}::timestamptz`)
  const after = decodeCursor(opts.cursor)
  if (after) {
    // No bucket arm: the `< now` clause above already confines the walk to the
    // past bucket the cursor's own derivation lands in.
    clauses.push(resumeArm(after, '<', sql))
  }
  const limit = clampLimit(opts.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)
  return keysetWindow(
    db,
    sql,
    clauses,
    `${SORT_TS} desc, e.uri collate "C" desc`,
    limit,
    nowMs,
  )
}

// The same scope as above, uncapped by repo or by page. Ties break by name so
// the rail doesn't reshuffle between reads.
export async function pgLoadTagsInScope(
  db: DbClient,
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

/**
 * Narrowed to the asked DIDs instead of reusing the capped
 * pgLoadFollowCandidates, which over a growing sidecar population would answer
 * "no sidecar" for every account past the cap. No serving horizon: the question
 * is whether the account wrote a sidecar at all.
 */
export async function pgDidsWithExtras(
  db: DbClient,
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

// The inverse of pgDidsWithEvents: the friend leg asks "of the accounts that
// put on events, which does the viewer follow", so this batch is the same for
// every viewer and cacheable as such. `limit` ranks by the events that can
// still become a card, so the cut drops dormant repos before active ones.
export async function pgEventPublisherDids(
  db: DbClient,
  cutoffMs: number,
  limit: number,
  nowMs: number,
): Promise<string[]> {
  const sql: SqlParams = { params: [] }
  const horizon = horizonClause(sql, cutoffMs)
  const now = push(sql, new Date(nowMs).toISOString())
  const { rows } = await db.query<{ did: string }>(
    `select did from events e
     where ${horizon}
     group by did
     order by count(*) filter (
       where e.starts_at is null or ${ORDER_TS} >= ${now}::timestamptz
     ) desc, count(*) desc, did
     limit ${push(sql, limit)}`,
    sql.params,
  )
  return rows.map((r) => r.did)
}

export async function pgDidsWithEvents(
  db: DbClient,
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

export async function pgGetVenuePresence(
  db: DbClient,
  did: string,
): Promise<string | null> {
  // Trimmed like every other presence leg, so a padded did finds the row they
  // wrote.
  const key = did.trim()
  if (!key || hasNul(key)) return null
  const { rows } = await db.query<{ record: string }>(
    `select record from venue_presence where did = $1`,
    [key],
  )
  return rows[0]?.record ?? null
}

/**
 * Only repos that have a record appear in the map, so "claimed" is
 * `map.has(did)`.
 */
export async function pgGetVenuePresences(
  db: DbClient,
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

// A venue's distance is its closest usable coordinate across its events, since
// its own record has none; the city comes from that location or a sibling
// entry.
export async function pgLoadFollowCandidates(
  db: DbClient,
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

// The row mapping narrows field-by-field, so a null column cannot leak into the
// optional-field contract, and an absent row answers as the empty state.

export async function pgGetMeta(
  db: DbClient,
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
  db: DbClient,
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
  db: DbClient,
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

export async function pgKnownRepos(db: DbClient): Promise<string[]> {
  const { rows } = await db.query<{ did: string }>(`select did from repo_state`)
  return rows.map((r) => r.did)
}

// The stalest `limit` due repos plus the seeds; selectReposToSync decides from
// there. repo_state grows with network-wide discovery, so reading all of it per
// sweep would scale transfer with the whole network.
export async function pgRepoSweepCandidates(
  db: DbClient,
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
  db: DbClient,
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
