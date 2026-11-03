import type {
  EventArtist,
  EventFacet,
  EventImage,
  EventLocation,
  EventMode,
  EventUri,
  VenueEvent,
} from './types'

// Venue's companion record: published on the same rkey as the calendar event
// so consumers can correlate by (repo, rkey) even without the `event` ref.
export const EXTRAS_COLLECTION = 'com.venuecms.event.extras'
const PRIMARY_EVENT_COLLECTION = 'community.lexicon.calendar.event'

export const DEFAULT_EVENT_COLLECTIONS = [
  PRIMARY_EVENT_COLLECTION,
  'events.smokesignal.calendar.event',
]

// Comma-separated env list → trimmed, deduped values.
export function parseCsvList(raw: string | undefined): string[] {
  if (!raw) return []
  const out = new Set<string>()
  for (const part of raw.split(',')) {
    const v = part.trim()
    if (v) out.add(v)
  }
  return [...out]
}

// Numeric env override with a fallback. Number('') is 0, so a set-but-empty
// variable would otherwise silently zero out a batch size or cadence instead
// of using the default. Every consumer is a size or duration, so negatives
// (a stray minus) also fall back rather than, say, making every repo
// permanently due or firing a timeout immediately.
export function envNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

export const DAY_MS = 24 * 60 * 60 * 1000
// Ingest horizon: events that ended more than ~a month ago are not worth
// indexing, and without a floor the network-wide backfill would pull every
// repo's full multi-year history into the store. The store shares one small
// redis with auth, and filling it to maxmemory takes sign-in down with
// ingest (VEN-971) — so the horizon is also the store's memory budget.
const DEFAULT_EVENT_MAX_AGE_DAYS = 30

// An override too large to be a day count (a value pasted in hours, seconds,
// or milliseconds) pushes the cutoff outside JS Date's ±8.64e15 range, and
// the Postgres legs cast the cutoff through toISOString — which throws
// there, so one env typo would turn into a permanently failing trim and
// (post-cutover) every pg read erroring into its fallback. CLAMPED to a
// century rather than falling back to the default: an oversized value's
// intent is "keep more", and now that the trim's DELETE is destructive, a
// silent fall to 30 days would erase exactly what the operator asked to
// keep. A century of horizon is keep-everything in practice.
const MAX_EVENT_AGE_DAYS = 36_500

// Oldest event time (ms) still accepted at ingest. Shared by the listRecords
// backfill, the firehose replay, and the store's age-based trim (both legs),
// so no path can admit (or keep) events another would reject. A zero or
// negative override is a misconfiguration (it would reject every event that
// has already started), so it falls back to the default rather than
// emptying the index; an oversized one clamps (see MAX_EVENT_AGE_DAYS).
export function ingestCutoffMs(
  nowMs: number,
  raw: string | undefined = process.env.EVENT_MAX_AGE_DAYS,
): number {
  const days = envNumber(raw, DEFAULT_EVENT_MAX_AGE_DAYS)
  const positive = days > 0 ? days : DEFAULT_EVENT_MAX_AGE_DAYS
  return nowMs - Math.min(positive, MAX_EVENT_AGE_DAYS) * DAY_MS
}

export type EventTimes = Pick<VenueEvent, 'createdAt' | 'startsAt' | 'endsAt'>

// The one shape of "an event's time": the later of its start and end (so a
// running long event stays live, and a broken endsAt that predates startsAt
// cannot drop an upcoming show), falling back to the record's createdAt only
// when the event carries no usable dates. createdAt is deliberately not part
// of the max: an archive import re-publishing years-old events gets a fresh
// createdAt, and judging those by publish time would defeat the horizon.
//
// Parameterized over the timestamp parser because two clocks share the
// structure and must not fork on it: the JS ingest clock (eventTimeMs, bare
// Date.parse) and the pg retention clock (pgOrderMs in db/migrations.ts,
// bounded by what Postgres can render). A rule change lands here once.
export function latestEventMs(
  event: EventTimes,
  parseTs: (value: string | undefined) => number | null,
): number | null {
  const starts = parseTs(event.startsAt)
  const ends = parseTs(event.endsAt)
  const latest =
    starts !== null && ends !== null ? Math.max(starts, ends) : (starts ?? ends)
  return latest ?? parseTs(event.createdAt)
}

function jsTsMs(value: string | undefined): number | null {
  if (!value) return null
  const t = Date.parse(value)
  return Number.isFinite(t) ? t : null
}

// Null when nothing parses — such a record has no usable time for sorting or
// grouping either, so it is junk to a calendar and callers drop it.
export function eventTimeMs(event: EventTimes): number | null {
  return latestEventMs(event, jsTsMs)
}

// The single ingest gate: both write paths call this, so the boundary
// semantics cannot fork between backfill and the firehose.
export function withinIngestHorizon(
  event: EventTimes,
  cutoffMs: number,
): boolean {
  const t = eventTimeMs(event)
  return t !== null && t >= cutoffMs
}

// The single source of truth for which lexicon collections count as calendar
// events — both the jetstream firehose subscription and the listRecords
// backfill must consume the same set or the index splits.
export function eventCollections(
  raw: string | undefined = process.env.JETSTREAM_COLLECTIONS,
): string[] {
  const parsed = parseCsvList(raw)
  return parsed.length > 0 ? parsed : DEFAULT_EVENT_COLLECTIONS
}

// Single source of the at:// URI shape — store keys are derived from it, so
// every producer (ingest, backfill, extras correlation) must build it here or
// deletes stop matching the keys that upserts wrote.
export function atUri(did: string, collection: string, rkey: string): string {
  return `at://${did}/${collection}/${rkey}`
}

// Inverse of atUri, for matching record subjects: null unless the string is
// exactly a three-segment at:// record reference.
export function parseAtUri(
  uri: string,
): { did: string; collection: string; rkey: string } | null {
  if (!uri.startsWith('at://')) return null
  const parts = uri.slice('at://'.length).split('/')
  if (parts.length !== 3) return null
  const [did, collection, rkey] = parts
  if (!did || !collection || !rkey) return null
  return { did, collection, rkey }
}

// The identity the app addresses an event by, collection-blind: the same
// record ingested under two collection variants is two uris but one event,
// so anything matching events across surfaces — bookmarks, friend activity,
// the activity feed's own cards — compares these rather than uris. Dids and
// rkeys cannot contain '/', so this join is unambiguous.
export function refKey(did: string, rkey: string): string {
  return `${did}/${rkey}`
}

// The (did, rkey) identities a set of at-uris refers to, for matching a
// batch of record references against stored events — bookmark subjects,
// friend-activity uris, an activity page's saved stars. Uris that are not
// record references (another bookmark client's records, which share the
// collection) refer to no event and contribute nothing.
export function refKeysOf(uris: Iterable<string>): Set<string> {
  const keys = new Set<string>()
  for (const uri of uris) {
    const ref = parseAtUri(uri)
    if (ref) keys.add(refKey(ref.did, ref.rkey))
  }
  return keys
}

// Start instant for ordering event lists: parsed epoch ms, +Infinity when the
// record has no parseable start, so undated events sink to the end of every
// ascending sort instead of each caller inventing its own fallback.
export function startInstantMs(startsAt: string | undefined): number {
  if (!startsAt) return Number.POSITIVE_INFINITY
  const t = Date.parse(startsAt)
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY
}

export function cleanStr(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed : undefined
}

export function toMode(value: unknown): EventMode | undefined {
  if (typeof value !== 'string') return undefined
  const tail = value.split('#').pop()
  if (tail === 'inperson' || tail === 'virtual' || tail === 'hybrid')
    return tail
  return undefined
}

export function toLocations(value: unknown): EventLocation[] {
  if (!Array.isArray(value)) return []
  const out: EventLocation[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const loc: EventLocation = {}
    const name = cleanStr(r.name)
    if (name) loc.name = name
    const latitude = cleanStr(r.latitude)
    if (latitude) loc.latitude = latitude
    const longitude = cleanStr(r.longitude)
    if (longitude) loc.longitude = longitude
    const street = cleanStr(r.street)
    if (street) loc.street = street
    const locality = cleanStr(r.locality)
    if (locality) loc.locality = locality
    const region = cleanStr(r.region)
    if (region) loc.region = region
    const country = cleanStr(r.country)
    if (country) loc.country = country
    const postalCode = cleanStr(r.postalCode)
    if (postalCode) loc.postalCode = postalCode
    if (Object.keys(loc).length > 0) out.push(loc)
  }
  return out
}

export function toUris(value: unknown): EventUri[] {
  if (!Array.isArray(value)) return []
  const out: EventUri[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const uri = typeof r.uri === 'string' ? r.uri : undefined
    if (!uri) continue
    out.push({
      uri,
      name: typeof r.name === 'string' && r.name ? r.name : undefined,
    })
  }
  return out
}

// The link facets published alongside `description`. The lexicon's facet is a
// general richtext annotation — bold, mentions and hashtags share the shape —
// so only the `#link` feature is kept, and only its uri: nothing downstream
// has a use for a byte range that does not point anywhere.
//
// Ranges are not checked against the description here. The renderer resolves
// every offset against the text it is about to display (lib/markdown.ts), and
// that is the only place the two are guaranteed to be the same string — a
// payload can outlive an edit to the record it came from.
export function toDescriptionFacets(
  value: unknown,
  description: string | undefined,
): EventFacet[] {
  if (!Array.isArray(value)) return []
  // Postgres rejects a NUL inside jsonb, so the write path strips them from
  // every string in the payload — which moves every byte after one. The
  // facets would then name ranges of a string that no longer exists, so a
  // description carrying a NUL keeps its text and loses its links rather
  // than linking the wrong words.
  if (description?.includes('\u0000')) return []
  const out: EventFacet[] = []
  for (const raw of value) {
    // The cap is a storage bound, not a rendering one: every facet rides in
    // the stored payload, and a repo must not get to choose how big that is.
    // The renderer applies its own (FACET_MAX).
    if (out.length >= DESCRIPTION_FACET_MAX) break
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const index = r.index
    if (!index || typeof index !== 'object') continue
    const { byteStart, byteEnd } = index as Record<string, unknown>
    if (
      typeof byteStart !== 'number' ||
      typeof byteEnd !== 'number' ||
      !Number.isInteger(byteStart) ||
      !Number.isInteger(byteEnd) ||
      byteStart < 0 ||
      byteEnd <= byteStart
    ) {
      continue
    }
    if (!Array.isArray(r.features)) continue
    for (const feature of r.features) {
      if (!feature || typeof feature !== 'object') continue
      const f = feature as Record<string, unknown>
      if (f.$type !== LINK_FACET_TYPE) continue
      const uri = cleanStr(f.uri)
      if (!uri) continue
      out.push({ byteStart, byteEnd, uri })
      // One range links to one place; a second link feature on the same range
      // is a malformed record, and the first is the one the text reads as.
      break
    }
  }
  return out
}

const LINK_FACET_TYPE = 'app.bsky.richtext.facet#link'
const DESCRIPTION_FACET_MAX = 256

export function toTags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out = new Set<string>()
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const v = raw.trim()
    if (v) out.add(v)
  }
  return [...out]
}

export function toArtists(value: unknown): EventArtist[] {
  if (!Array.isArray(value)) return []
  const out: EventArtist[] = []
  for (let i = 0; i < value.length; i++) {
    const raw = value[i]
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const name = cleanStr(r.name)
    if (!name) continue
    const artist: EventArtist = {
      name,
      order: typeof r.order === 'number' ? r.order : i,
    }
    const url = cleanStr(r.url)
    if (url) artist.url = url
    const image = cleanStr(r.image)
    if (image) artist.image = image
    const uri = cleanStr(r.uri)
    if (uri) artist.uri = uri
    out.push(artist)
  }
  return out.sort((a, b) => a.order - b.order)
}

// Read-time join: overlay sidecar artists onto an event without mutating the
// stored event record. When the sidecar is absent (or carries no artists) we
// keep whatever artists the event itself carried (e.g. a locally-authored
// event), so the join never destroys data it did not add. Lives here rather
// than in the store so the redis reader (store.ts) and the Postgres reader
// (db/reads.ts) apply the identical rule.
export function mergeArtists(
  event: VenueEvent,
  artists: EventArtist[] | null | undefined,
): VenueEvent {
  if (artists?.length) return { ...event, artists }
  return event
}

// Stored payloads can predate the current schema (older writers, manual
// repairs), so both store readers — parseEvent in store.ts and rowEvent in
// db/reads.ts — normalize the array fields the rest of the app dereferences
// through this one rule; otherwise "servable event" becomes store-dependent.
export function normalizeStoredEvent(event: VenueEvent): VenueEvent {
  if (!Array.isArray(event.tags)) event.tags = []
  if (!Array.isArray(event.locations)) event.locations = []
  if (!Array.isArray(event.uris)) event.uris = []
  return event
}

// Blob refs reach us as lexicon JSON — { $type: 'blob', ref: { $link: cid },
// mimeType, size } — from both jetstream and listRecords; a bare string ref
// is tolerated as a cheap variant. Requiring `ref` keeps strongRef shapes
// ({ uri, cid }) from being mistaken for blobs.
function blobCid(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined
  const r = value as Record<string, unknown>
  if (r.ref && typeof r.ref === 'object') {
    const link = cleanStr((r.ref as Record<string, unknown>).$link)
    if (link) return link
  }
  if (typeof r.ref === 'string') return cleanStr(r.ref)
  return undefined
}

function toDimension(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined
}

// First usable cover from the record's media[]. Two additive extensions to
// community.lexicon.calendar.event coexist on the firehose:
//   - Venue's app.bsky.embed.images#image entries — blob under `image`,
//     camelCase `aspectRatio` (see venue-platform packages/atproto).
//   - Entries with the blob under `content`, snake_case `aspect_ratio`,
//     and a `role` field, as observed live on jetstream.
export function toImage(value: unknown): EventImage | undefined {
  if (!Array.isArray(value)) return undefined
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const blobRaw = blobCid(r.image) ? r.image : r.content
    const cid = blobCid(blobRaw)
    if (!cid) continue
    // blobCid only returns for object-shaped refs, so the cast is safe.
    const blob = blobRaw as Record<string, unknown>
    const mimeType = cleanStr(blob.mimeType)
    // A declared non-image blob (video, pdf) must not become the cover.
    if (mimeType && !mimeType.startsWith('image/')) continue
    const image: EventImage = { cid }
    const alt = cleanStr(r.alt)
    if (alt) image.alt = alt
    if (mimeType) image.mimeType = mimeType
    const arRaw = r.aspectRatio ?? r.aspect_ratio
    if (arRaw && typeof arRaw === 'object') {
      const ar = arRaw as Record<string, unknown>
      const width = toDimension(ar.width)
      const height = toDimension(ar.height)
      if (width && height) {
        image.width = width
        image.height = height
      }
    }
    return image
  }
  return undefined
}

// The storage identity of an extras sidecar (VEN-847). Collection is
// deliberately absent: a sidecar cannot know which event collection its
// target lives in, and (did, rkey) is already unique per repo across the
// configured collections — so keying by the pair gives every sidecar exactly
// one home instead of one candidate URI per collection.
export type ExtrasTarget = { did: string; rkey: string }

// Resolve which event an extras record annotates: the `event` strong ref's
// (did, rkey) when present, otherwise the sidecar's own — the publisher
// convention is the calendar event on the same rkey in the same repo. A
// malformed at:// ref resolves to null rather than the same-rkey fallback:
// the publisher named a target it failed to express, and rebinding the
// artists to whatever event shares the sidecar's rkey would attach them to
// an event the record never pointed at. (Under the old URI keying such a
// ref became an inert key; null is its equivalent.)
export function extrasTarget(
  did: string,
  rkey: string,
  record: Record<string, unknown>,
): ExtrasTarget | null {
  const ref = cleanStr(record.event)
  if (ref && ref.startsWith('at://')) {
    const parsed = parseAtUri(ref)
    return parsed ? { did: parsed.did, rkey: parsed.rkey } : null
  }
  return { did, rkey }
}

export function toEvent(
  collection: string,
  did: string,
  rkey: string,
  cid: string | undefined,
  record: Record<string, unknown>,
): VenueEvent | null {
  const name = typeof record.name === 'string' ? record.name.trim() : ''
  const createdAt = typeof record.createdAt === 'string' ? record.createdAt : ''
  if (!name || !createdAt) return null
  const description =
    typeof record.description === 'string' ? record.description : undefined
  const facets = toDescriptionFacets(record.descriptionFacets, description)
  return {
    uri: atUri(did, collection, rkey),
    cid,
    did,
    rkey,
    name,
    description,
    ...(facets.length > 0 ? { descriptionFacets: facets } : {}),
    createdAt,
    startsAt: typeof record.startsAt === 'string' ? record.startsAt : undefined,
    endsAt: typeof record.endsAt === 'string' ? record.endsAt : undefined,
    mode: toMode(record.mode),
    status: typeof record.status === 'string' ? record.status : undefined,
    locations: toLocations(record.locations),
    uris: toUris(record.uris),
    tags: toTags(record.tags),
    image: toImage(record.media),
    source: 'atproto',
  }
}
