// Pure module: no pg import, no node-only APIs — callers pass the DbClient.

import { geoCellsOf } from '../events/geo.ts'
import { parseAtUri } from '../events/parse.ts'
import {
  artistNames,
  eventTokens,
  locationText,
  tokensOf,
} from '../events/text.ts'
import { orderTsSql, pgTsMs } from './schema.ts'
import type { DbClient } from './schema.ts'
import type { ExtrasTarget } from '../events/parse.ts'
import type { RepoState } from '../events/store.ts'
import type { EventExtras, EventLocation, VenueEvent } from '../events/types.ts'

// Emitted as the token list, not raw prose, so to_tsvector('simple', …) yields exactly what
// tokenize() produces. Stored as record_text so search_text can be re-joined in SQL.
export function eventSearchText(e: VenueEvent): string {
  return capTokens([...eventTokens(e)].join(' '), RECORD_TEXT_MAX)
}

// Never '': the column's migration rules it out, and an all-NUL name strips to it here.
function venueNameParam(extras: EventExtras): string | null {
  const name = extras.venueName ? stripNul(extras.venueName).trim() : ''
  return name || null
}

// The venue name lives on this half: the calendar record has no field for it.
export function extrasSearchText(extras: EventExtras): string {
  // Venue name first: the cap clips the tail, and it is the field readers actually type.
  const names = extras.venueName ? [extras.venueName] : []
  names.push(...artistNames(extras.artists))
  return capTokens([...tokensOf(names)].join(' '), EXTRAS_TEXT_MAX)
}

// Never throws: one bad network date must not fail its whole chunk and wedge the repo's rev.
// Outside pgTsMs's bounds the event reads as undated.
function tsOrNull(value: string | undefined): string | null {
  const ms = pgTsMs(value)
  return ms === null ? null : new Date(ms).toISOString()
}

function lowerTags(tags: string[]): string[] {
  return [...new Set(tags.map((t) => stripNul(t.toLowerCase())))]
}

function locationsText(locations: EventLocation[]): string[] {
  const out = new Set<string>()
  for (const l of locations) {
    for (const v of locationText(l)) out.add(stripNul(v.toLowerCase()))
  }
  return [...out]
}

// Postgres rejects U+0000 in text and jsonb; a deterministic statement error would wedge
// that repo on every retry, and NUL means nothing in any field this store reads.
function stripNul(value: string): string {
  return value.includes('\u0000') ? value.replaceAll('\u0000', '') : value
}

// Per string before serializing: replaceAll on the JSON would also hit an escaped literal
// `\u0000` and leave a bare backslash. Keys too, since jsonb rejects the escape anywhere.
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

// Under tsvector's 1MiB limit, which the generated `search` column errors past. Cut at a
// token boundary so no partial token matches.
const RECORD_TEXT_MAX = 400_000
const EXTRAS_TEXT_MAX = 100_000

function capTokens(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.lastIndexOf(' ', max)
  return text.slice(0, cut > 0 ? cut : max)
}

// Keys come from the URI, not the payload's did/rkey, so the dedupe and ON CONFLICT agree on
// identity; otherwise a chunk dies with "cannot affect row a second time".
type EventRow = {
  e: VenueEvent
  id: { did: string; collection: string; rkey: string }
}

// `cid` is deliberately not a column here: only pgSetEventCid writes it, and readers take
// coalesce(payload->>'cid', cid).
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
const columnsOf = (table: string) =>
  [...MUTABLE_COLUMNS, 'search_text'].map((c) => `${table}.${c}`).join(', ')
const EVENT_CHANGED = `(${columnsOf('events')}) is distinct from (${columnsOf('excluded')})`

// The one join rule for search_text; every writer goes through it so none tokenizes differently.
function joinedSearchSql(recordText: string, did: string, rkey: string) {
  return `${recordText} || coalesce((
    select ' ' || x.search_text from event_extras x
    where x.did = ${did} and x.rkey = ${rkey}
  ), '')`
}

// 17 params per row, far under pg's 65535 cap.
const UPSERT_ROWS = 100

// Skips URIs with no collection rather than inventing one, which would collapse distinct
// malformed URIs onto one row. Deduped on the parsed triple, last write wins.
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

// The follow-up refresh re-joins against *committed* extras: under READ COMMITTED a
// concurrent sidecar write and this insert can't see each other, so whichever commits second
// must re-join. Guarded on change, not on a sidecar existing, or a concurrent delete leaks.
export async function pgUpsertEvents(
  db: DbClient,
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

// Runs unconditionally so it also heals drifted rows; the distinct-guard keeps no-change a read.
async function refreshJoinedSearch(
  db: DbClient,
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

// Every column is in the conflict set, or a cleared venue name or lineup would survive.
export async function pgUpsertExtras(
  db: DbClient,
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
  db: DbClient,
  target: ExtrasTarget,
): Promise<void> {
  await db.query(`delete from event_extras where did = $1 and rkey = $2`, [
    target.did,
    target.rkey,
  ])
  await refreshJoinedSearch(db, target)
}

// A (did, rkey) sidecar is reclaimable only while no event row in any collection holds the
// pair. Correlated to the target alias `x`.
function noSurvivingTwinSql(survives = 'true'): string {
  return `not exists (
    select 1 from events e
    where e.did = x.did and e.rkey = x.rkey and ${survives}
  )`
}

// Reclaims the sidecar by the URI's key, not the DELETE's result: the event may never have
// been stored while its sidecar was. Two statements, not a CTE, because a CTE's outer query
// still sees the deleted row.
export async function pgDeleteEvent(db: DbClient, uri: string): Promise<void> {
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

// Reclaims only sidecars of rows this DELETE killed: one that arrived ahead of its event must
// survive. The second statement ages out sidecars no event has held for a full window.
export async function pgTrimEvents(
  db: DbClient,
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

// Written only here, unconditionally; the payload's inline cid still wins at read time.
export async function pgSetEventCid(
  db: DbClient,
  uri: string,
  cid: string,
): Promise<void> {
  await db.query(
    `update events set cid = $2, updated_at = now() where uri = $1`,
    [uri, cid],
  )
}

export async function pgSetMeta(
  db: DbClient,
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

// Row existence is membership, so registering must not disturb an earlier sync's state.
export async function pgAddKnownRepos(
  db: DbClient,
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
  db: DbClient,
  did: string,
  atMs: number,
): Promise<void> {
  await db.query(
    `insert into repo_state (did, synced_at_ms) values ($1, $2)
     on conflict (did) do update set synced_at_ms = excluded.synced_at_ms`,
    [did, atMs],
  )
}

// Full replace, so a state without `pds` clears a stale endpoint. `synced_at_ms` belongs to
// pgMarkRepoSynced.
export async function pgSetRepoState(
  db: DbClient,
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
  db: DbClient,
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
  db: DbClient,
  did: string,
): Promise<void> {
  await db.query(`delete from venue_presence where did = $1`, [did])
}
