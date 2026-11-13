// Frozen snapshot of the hand-written coercers that validated every server fn
// before this package existed, so equivalence.test.ts can prove the schemas
// replacing them accept and produce the same things. Nothing ships against
// these; they exist to be compared against.
//
// Every body here was diffed against its original in `apps/web/src/lib` at
// commit bd256be, the merge-base of this branch, and matches modulo comments
// and prettier's wrapping. Re-verify the same way rather than reading them as
// current app code — dev may have moved on, and a body edited to make a test
// pass would quietly make this suite prove nothing.
//
// The primitives they call are imported rather than copied: those moved into
// ./primitives unchanged, and apps/web's own suites (search.test.ts,
// url.test.ts, first-run.test.ts, return-to.test.ts, …) now run against the
// moved copies, which is what holds up that half.

import { isValidRecordKey } from '@atproto/syntax'
import {
  cleanParam,
  cleanStr,
  clampLimit,
  isDid,
  isRecord as isObject,
  numberParam,
  parseInterests,
  parseRegion,
  safeHref,
  sanitizeReturnTo,
  tagParam,
} from './primitives.ts'
import type { SavedRegion } from './primitives.ts'

type EventMode = 'inperson' | 'virtual' | 'hybrid'
type FacetKind = 'location' | 'tag' | 'artist' | 'city'
const FACET_KINDS: readonly FacetKind[] = ['location', 'tag', 'artist', 'city']
const RSVP_STATUSES = ['going', 'interested', 'notgoing'] as const
type RsvpStatus = (typeof RSVP_STATUSES)[number]
const PRESENCE_FIELD_MAX = { name: 120, description: 1000, url: 500 } as const
const MAX_INTERESTS_INPUT = 100
const MAX_PACK_VENUES = 5
const DEFAULT_FACET_LIMIT = 20
const MAX_FACET_LIMIT = 50

type EventFilters = {
  q?: string
  location?: string
  mode?: string
  tag?: string[]
  artist?: string
  lat?: number
  lng?: number
  radius?: number
  city?: string
}

export function toUrlFilters(data: Record<string, unknown>): EventFilters {
  return {
    q: cleanParam(data.q),
    location: cleanParam(data.location),
    mode: cleanParam(data.mode),
    tag: tagParam(data.tag),
    artist: cleanParam(data.artist),
  }
}

export function toEventFilters(data: Record<string, unknown>): EventFilters {
  return {
    ...toUrlFilters(data),
    lat: numberParam(data.lat),
    lng: numberParam(data.lng),
    radius: numberParam(data.radius),
    city: cleanParam(data.city),
  }
}

type EventsRequest = EventFilters & { cursor?: string; limit?: number }

export function toEventsRequest(data: Record<string, unknown>): EventsRequest {
  return {
    ...toEventFilters(data),
    cursor: cleanParam(data.cursor),
    limit: numberParam(data.limit),
  }
}

type FacetRequest = { facet: FacetKind; q: string; limit: number }

export function toFacetRequest(data: Record<string, unknown>): FacetRequest {
  const facet = data.facet
  if (typeof facet !== 'string' || !FACET_KINDS.includes(facet as FacetKind)) {
    throw new Error(`Unknown facet: ${String(facet)}`)
  }
  return {
    facet: facet as FacetKind,
    q: typeof data.q === 'string' ? data.q.trim() : '',
    limit: clampLimit(
      numberParam(data.limit),
      DEFAULT_FACET_LIMIT,
      MAX_FACET_LIMIT,
    ),
  }
}

export function toEventRef(data: { did: string; rkey: string }): {
  did: string
  rkey: string
} {
  return { did: String(data.did), rkey: String(data.rkey) }
}

type RsvpInput = {
  did: string
  rkey: string
  status: RsvpStatus | null
  knownRkey?: string | null
}

export function toRsvpInput(data: unknown): RsvpInput {
  if (!isObject(data)) throw new Error('invalid rsvp input')
  const did = typeof data.did === 'string' ? data.did.trim() : ''
  const rkey = typeof data.rkey === 'string' ? data.rkey.trim() : ''
  if (!did || !rkey) throw new Error('did and rkey are required')
  let knownRkey: string | null | undefined
  if (data.knownRkey !== undefined) {
    if (data.knownRkey === null) {
      knownRkey = null
    } else if (
      typeof data.knownRkey === 'string' &&
      isValidRecordKey(data.knownRkey)
    ) {
      knownRkey = data.knownRkey
    } else {
      throw new Error('invalid rsvp rkey')
    }
  }
  if (data.status === null || data.status === undefined) {
    return { did, rkey, status: null, knownRkey }
  }
  const status = data.status
  if (
    typeof status !== 'string' ||
    !(RSVP_STATUSES as readonly string[]).includes(status)
  ) {
    throw new Error('invalid rsvp status')
  }
  return { did, rkey, status: status as RsvpStatus, knownRkey }
}

export function toAccountRef(data: unknown): { did: string } {
  const did =
    typeof data === 'object' && data !== null && 'did' in data ? data.did : null
  if (typeof did !== 'string' || !isDid(did)) {
    throw new Error('invalid account ref')
  }
  return { did }
}

type DiscoveryPrefs = { region: SavedRegion | null; interests: string[] }

export function toDiscoveryPrefs(data: unknown): DiscoveryPrefs {
  if (!isObject(data)) throw new Error('invalid prefs input')
  if (!Array.isArray(data.interests)) throw new Error('interests are required')
  if (data.interests.length > MAX_INTERESTS_INPUT) {
    throw new Error('too many interests')
  }
  const interests = parseInterests(data.interests)
  if (interests === null) throw new Error('interests must be strings')
  return {
    region: data.region === null ? null : parseRegion(data.region),
    interests,
  }
}

type DiscoveryPrefsPatch = {
  region: SavedRegion | null
  interests: string[] | null
}

export function toDiscoveryPrefsPatch(data: unknown): DiscoveryPrefsPatch {
  if (!isObject(data)) throw new Error('invalid prefs input')
  if (data.interests === null || data.interests === undefined) {
    return {
      region: data.region === null ? null : parseRegion(data.region),
      interests: null,
    }
  }
  return toDiscoveryPrefs(data)
}

type FollowPackInput = { dids: string[] }

export function toFollowPackInput(data: unknown): FollowPackInput {
  if (!isObject(data)) throw new Error('invalid pack input')
  if (!Array.isArray(data.dids)) throw new Error('dids are required')
  const dids = [
    ...new Set(
      data.dids.filter((d): d is string => typeof d === 'string' && isDid(d)),
    ),
  ]
  if (dids.length === 0) throw new Error('dids are required')
  if (dids.length > MAX_PACK_VENUES) throw new Error('too many venues')
  return { dids }
}

export function toFollowSuggestionsInput(input: unknown): {
  region: SavedRegion | null
} {
  return { region: isObject(input) ? parseRegion(input.region) : null }
}

type VenueRef = { did: string }

export function toVenueRef(data: unknown): VenueRef {
  if (!isObject(data)) throw new Error('invalid venue ref')
  const did = typeof data.did === 'string' ? data.did.trim() : ''
  if (!isDid(did)) throw new Error('a venue DID is required')
  return { did }
}

type VenueEventsRequest = VenueRef & { cursor?: string; limit?: number }

export function toVenueEventsRequest(data: unknown): VenueEventsRequest {
  if (!isObject(data)) throw new Error('invalid venue events request')
  return {
    ...toVenueRef(data),
    cursor: cleanParam(data.cursor),
    limit: numberParam(data.limit),
  }
}

type VenuePresence = { name?: string; description?: string; url?: string }
type ClaimInput = { did: string; presence: VenuePresence }

function optionalField(
  value: unknown,
  label: string,
  max: number,
): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error(`${label} must be a string`)
  const v = cleanStr(value)
  if (!v) return undefined
  if (v.length > max) throw new Error(`${label} is too long`)
  return v
}

export function toClaimInput(data: unknown): ClaimInput {
  if (!isObject(data)) throw new Error('invalid claim input')
  const { did } = toVenueRef(data)
  const presence: VenuePresence = {}
  const name = optionalField(data.name, 'name', PRESENCE_FIELD_MAX.name)
  if (name) presence.name = name
  const description = optionalField(
    data.description,
    'about',
    PRESENCE_FIELD_MAX.description,
  )
  if (description) presence.description = description
  const url = optionalField(data.url, 'link', PRESENCE_FIELD_MAX.url)
  if (url) {
    if (!safeHref(url)) throw new Error('link must be an http(s) URL')
    presence.url = url
  }
  if (!presence.name && !presence.description && !presence.url) {
    throw new Error('add a name, about, or link to claim this page')
  }
  return { did, presence }
}

type SaveInput = { did: string; rkey: string; saved: boolean }
type FollowInput = { did: string; following: boolean }

export function toSaveInput(data: unknown): SaveInput {
  if (!isObject(data)) throw new Error('invalid save input')
  const did = typeof data.did === 'string' ? data.did.trim() : ''
  const rkey = typeof data.rkey === 'string' ? data.rkey.trim() : ''
  if (!did || !rkey) throw new Error('did and rkey are required')
  if (typeof data.saved !== 'boolean') throw new Error('saved must be boolean')
  return { did, rkey, saved: data.saved }
}

export function toFollowInput(data: unknown): FollowInput {
  if (!isObject(data)) throw new Error('invalid follow input')
  const did = typeof data.did === 'string' ? data.did.trim() : ''
  if (!did) throw new Error('did is required')
  if (typeof data.following !== 'boolean') {
    throw new Error('following must be boolean')
  }
  return { did, following: data.following }
}

type EarlierInput = { cursor?: string }

export function toEarlierInput(data: unknown): EarlierInput {
  if (data === undefined || data === null) return {}
  if (!isObject(data)) throw new Error('invalid earlier input')
  const cursor = cleanParam(data.cursor)
  return cursor === undefined ? {} : { cursor }
}

export function toLoginInput(input: unknown): {
  handle: string
  returnTo?: string
} {
  const record = input as { handle?: unknown; returnTo?: unknown } | null
  if (typeof record?.handle !== 'string') {
    throw new Error('expected { handle: string }')
  }
  return {
    handle: record.handle,
    returnTo: sanitizeReturnTo(record.returnTo),
  }
}

// `unknown` is the honest input type for every one of these: they validated
// server fn payloads, which is to say whatever a client sent. The two that
// were declared narrower (toEventRef, and the filter trio's
// `Record<string, unknown>`) are wrapped rather than re-declared, so the
// equivalence table can hand all of them the same junk.
export const LEGACY_COERCERS = {
  toUrlFilters: (d: unknown) => toUrlFilters(d as Record<string, unknown>),
  toEventFilters: (d: unknown) => toEventFilters(d as Record<string, unknown>),
  toEventsRequest: (d: unknown) =>
    toEventsRequest(d as Record<string, unknown>),
  toFacetRequest: (d: unknown) => toFacetRequest(d as Record<string, unknown>),
  toEventRef: (d: unknown) => toEventRef(d as { did: string; rkey: string }),
  toRsvpInput,
  toAccountRef,
  toDiscoveryPrefs,
  toDiscoveryPrefsPatch,
  toFollowPackInput,
  toFollowSuggestionsInput,
  toVenueRef,
  toVenueEventsRequest,
  toClaimInput,
  toSaveInput,
  toFollowInput,
  toEarlierInput,
  toLoginInput,
} satisfies Record<string, (data: unknown) => unknown>

export type LegacyCoercerName = keyof typeof LEGACY_COERCERS

export type { EventMode }
