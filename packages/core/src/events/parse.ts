import {
  cleanStr,
  EVENT_COLLECTION,
  EVENT_MAX_AGE_DAYS_DEFAULT,
} from '@onandon/events-contracts/primitives'
import {
  envNumber,
  eventCollectionsRaw,
  eventMaxAgeDaysRaw,
  parseCsvList,
} from '../config.ts'
import type {
  EventArtist,
  EventExtras,
  EventFacet,
  EventImage,
  EventLocation,
  EventMode,
  EventUri,
  VenueEvent,
} from './types.ts'

// Published on the same rkey as the calendar event it annotates.
export const EXTRAS_COLLECTION = 'com.venuecms.event.extras'

export const DEFAULT_EVENT_COLLECTIONS = [
  EVENT_COLLECTION,
  'events.smokesignal.calendar.event',
]

export const DAY_MS = 24 * 60 * 60 * 1000

// Clamped rather than defaulted: an oversized override means "keep more", and past
// Date's range the Postgres legs' toISOString throws.
const MAX_EVENT_AGE_DAYS = 36_500

// Shared by backfill, replay and the store's trim, so no path admits what another
// rejects. A non-positive override would reject every started event, so it falls back.
export function ingestCutoffMs(
  nowMs: number,
  raw: string | undefined = eventMaxAgeDaysRaw(),
): number {
  const days = envNumber(raw, EVENT_MAX_AGE_DAYS_DEFAULT)
  const positive = days > 0 ? days : EVENT_MAX_AGE_DAYS_DEFAULT
  return nowMs - Math.min(positive, MAX_EVENT_AGE_DAYS) * DAY_MS
}

export type EventTimes = Pick<VenueEvent, 'createdAt' | 'startsAt' | 'endsAt'>

// The later of start and end, else createdAt only when no dates parse: an archive
// import re-publishes old events with a fresh createdAt. Shared with pgOrderMs (db/schema.ts).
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

export function eventTimeMs(event: EventTimes): number | null {
  return latestEventMs(event, jsTsMs)
}

export function withinIngestHorizon(
  event: EventTimes,
  cutoffMs: number,
): boolean {
  const t = eventTimeMs(event)
  return t !== null && t >= cutoffMs
}

// The firehose subscription and the backfill must consume the same set, or the index splits.
export function eventCollections(
  raw: string | undefined = eventCollectionsRaw(),
): string[] {
  const parsed = parseCsvList(raw)
  return parsed.length > 0 ? parsed : DEFAULT_EVENT_COLLECTIONS
}

// Store keys derive from this; build every URI here or deletes stop matching upserts.
export function atUri(did: string, collection: string, rkey: string): string {
  return `at://${did}/${collection}/${rkey}`
}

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

// Collection-blind: the same record under two collection variants is one event.
export function refKey(did: string, rkey: string): string {
  return `${did}/${rkey}`
}

export function refKeysOf(uris: Iterable<string>): Set<string> {
  const keys = new Set<string>()
  for (const uri of uris) {
    const ref = parseAtUri(uri)
    if (ref) keys.add(refKey(ref.did, ref.rkey))
  }
  return keys
}

// +Infinity for no parseable start, so undated events sort last.
export function startInstantMs(startsAt: string | undefined): number {
  if (!startsAt) return Number.POSITIVE_INFINITY
  const t = Date.parse(startsAt)
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY
}

// A date-only value is an all-day event. Records are unvalidated, so `T`, `t` and
// the space RFC 3339 §5.6 permits all occur as the separator.
export function hasTimeOfDay(value: string | undefined): boolean {
  return value !== undefined && /\d{2}[Tt ]\d{2}:/.test(value)
}

// Separate from hasTimeOfDay: the RSS feed treats a date-only value and a zoneless
// timed one differently.
export function hasZoneDesignator(value: string | undefined): boolean {
  return value !== undefined && /(?:[Zz]|[+-]\d{2}:?\d{2})$/.test(value)
}

// Unlike cleanParam, 'all' is a venue's name here, not a sentinel.
export { cleanStr } from '@onandon/events-contracts/primitives'

export function toMode(value: unknown): EventMode | undefined {
  if (typeof value !== 'string') return undefined
  const tail = value.split('#').pop()
  if (tail === 'inperson' || tail === 'virtual' || tail === 'hybrid')
    return tail
  return undefined
}

// Read by field name, not `$type`: the tag is routinely absent and each key
// belongs to exactly one variant.
const LOCATION_FIELDS = [
  ['name', 'name'],
  ['latitude', 'latitude'],
  ['longitude', 'longitude'],
  ['altitude', 'altitude'],
  ['street', 'street'],
  ['locality', 'locality'],
  ['region', 'region'],
  ['country', 'country'],
  ['postalCode', 'postalCode'],
  ['uri', 'uri'],
  ['fsq_place_id', 'fsqPlaceId'],
] as const satisfies ReadonlyArray<readonly [string, keyof EventLocation]>

// `value` names nothing on its own, so only the tag marks an H3 cell.
const HTHREE_TYPE = 'community.lexicon.location.hthree'

export function toLocations(value: unknown): EventLocation[] {
  if (!Array.isArray(value)) return []
  const out: EventLocation[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const loc: EventLocation = {}
    for (const [key, field] of LOCATION_FIELDS) {
      const v = cleanStr(r[key])
      if (v) loc[field] = v
    }
    if (r.$type === HTHREE_TYPE) {
      const h3 = cleanStr(r.value)
      if (h3) loc.h3 = h3
    }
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

// Only `#link` features are kept. Ranges are checked by the renderer against the
// text it displays (lib/markdown.ts), the only place both are the same string.
export function toDescriptionFacets(
  value: unknown,
  description: string | undefined,
): EventFacet[] {
  if (!Array.isArray(value)) return []
  // The write path strips NULs (Postgres jsonb rejects them), shifting every later
  // byte, so the links would land on the wrong words.
  if (description?.includes('\u0000')) return []
  const out: EventFacet[] = []
  for (const raw of value) {
    // A storage bound: a repo must not choose the stored payload's size.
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
      // A second link feature on one range is malformed; the first wins.
      break
    }
  }
  return out
}

const LINK_FACET_TYPE = 'app.bsky.richtext.facet#link'
const DESCRIPTION_FACET_MAX = 256

// From `descriptionFacets` (VenueCMS) or `facets` (other publishers).
function toEventLinkFacets(
  record: Record<string, unknown>,
  description: string | undefined,
): EventFacet[] {
  const byRange = new Map<string, EventFacet>()
  for (const facet of [
    ...toDescriptionFacets(record.descriptionFacets, description),
    ...toDescriptionFacets(record.facets, description),
  ]) {
    const key = `${facet.byteStart}:${facet.byteEnd}`
    if (!byRange.has(key)) byRange.set(key, facet)
  }
  return [...byRange.values()].slice(0, DESCRIPTION_FACET_MAX)
}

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

// The byte range is deliberately ignored: scrapers use a zero-length range to tag
// the whole record.
function toFacetTags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const features = (raw as Record<string, unknown>).features
    if (!Array.isArray(features)) continue
    for (const feature of features) {
      if (out.length >= DESCRIPTION_FACET_MAX) return out
      if (!feature || typeof feature !== 'object') continue
      const f = feature as Record<string, unknown>
      if (f.$type !== TAG_FACET_TYPE || typeof f.tag !== 'string') continue
      out.push(f.tag.trim().replace(/^#+/, ''))
    }
  }
  return out
}

const TAG_FACET_TYPE = 'app.bsky.richtext.facet#tag'

// Case-insensitively deduped, first spelling wins, matching the events.tags column.
function toEventTags(record: Record<string, unknown>): string[] {
  const byKey = new Map<string, string>()
  for (const tag of toTags([
    ...toTags(record.tags),
    ...toFacetTags(record.descriptionFacets),
    ...toFacetTags(record.facets),
  ])) {
    const key = tag.toLowerCase()
    if (!byKey.has(key)) byKey.set(key, tag)
  }
  return [...byKey.values()]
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

const VENUE_NAME_MAX = 120

// A sidecar may target an event in another repo, and may credit its lineup, but
// not rename its venue: the row is written whole, so that would erase the real one.
export function toExtras(
  record: Record<string, unknown>,
  writerDid: string,
  target: ExtrasTarget,
): EventExtras {
  const extras: EventExtras = { artists: toArtists(record.artists) }
  if (writerDid !== target.did) return extras
  const venue = record.venue
  if (venue && typeof venue === 'object') {
    // Stripped here, not at the write: a NUL-only name would keep a row for nothing.
    const raw = (venue as Record<string, unknown>).name
    const name = cleanStr(
      typeof raw === 'string' ? raw.replaceAll('\u0000', '') : raw,
    )
    if (name) extras.venueName = name.slice(0, VENUE_NAME_MAX)
  }
  return extras
}

// Asked of the unit: an empty sidecar is a row delete, and a cleared lineup keeps its venue name.
export function hasExtras(extras: EventExtras): boolean {
  return extras.artists.length > 0 || extras.venueName !== undefined
}

// With no sidecar artists, the event's own are kept.
export function mergeExtras(
  event: VenueEvent,
  extras: EventExtras | null | undefined,
): VenueEvent {
  if (!extras) return event
  const merged =
    extras.artists.length > 0 ? { ...event, artists: extras.artists } : event
  if (extras.venueName === undefined) return merged
  // A fresh object either way: callers hold stored payloads.
  return { ...merged, venueName: extras.venueName }
}

// Stored payloads can predate the current schema.
export function normalizeStoredEvent(event: VenueEvent): VenueEvent {
  if (!Array.isArray(event.tags)) event.tags = []
  if (!Array.isArray(event.locations)) event.locations = []
  if (!Array.isArray(event.uris)) event.uris = []
  return event
}

// Requiring `ref` keeps strongRefs ({ uri, cid }) from being read as blobs;
// on the legacy branch the `uri === undefined` guard does that job.
function blobCid(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined
  const r = value as Record<string, unknown>
  if (r.ref && typeof r.ref === 'object') {
    const link = cleanStr((r.ref as Record<string, unknown>).$link)
    if (link) return link
  }
  if (typeof r.ref === 'string') return cleanStr(r.ref)
  // Legacy blob JSON carries the cid at the top level, with no ref.
  if (typeof r.cid === 'string' && r.uri === undefined) return cleanStr(r.cid)
  return undefined
}

function toDimension(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined
}

// Cover preference among media[] entries: a full-size role (flyer, header)
// beats a role-less or unknown entry, which beats an explicit thumbnail;
// ties keep array order. The role vocabulary {thumbnail, flyer, header} is
// the published calendar.event schema's, but ranking stays permissive:
// unknown roles are never dropped, only ordered.
const FULL_SIZE_ROLES = new Set(['flyer', 'header'])

function roleRank(role: string | undefined): number {
  if (!role) return 1
  if (FULL_SIZE_ROLES.has(role)) return 0
  return role === 'thumbnail' ? 2 : 1
}

// Two extensions coexist on the firehose: the blob under `image` with `aspectRatio`,
// or under `content` with `aspect_ratio` and a `role` (see roleRank above).
export function toImage(value: unknown): EventImage | undefined {
  if (!Array.isArray(value)) return undefined
  let best: { rank: number; image: EventImage } | undefined
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const blobRaw = blobCid(r.image) ? r.image : r.content
    const cid = blobCid(blobRaw)
    if (!cid) continue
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
    const rank = roleRank(cleanStr(r.role)?.toLowerCase())
    if (!best || rank < best.rank) best = { rank, image }
    if (best.rank === 0) break
  }
  return best?.image
}

// No collection: a sidecar can't know its target's, and (did, rkey) is unique per repo.
export type ExtrasTarget = { did: string; rkey: string }

// The `event` strong ref, else the sidecar's own (did, rkey). A malformed ref is
// null, not the fallback: it must not attach artists to an event it never named.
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
  const facets = toEventLinkFacets(record, description)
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
    tags: toEventTags(record),
    image: toImage(record.media),
    source: 'atproto',
  }
}
