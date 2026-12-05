import {
  DEFAULT_FACET_LIMIT,
  EVENT_MODES,
  gridCoord,
  MAX_FACET_LIMIT,
  usableGridCoords,
} from '@onandon/events-contracts'
import { announceIssued, wasIssued } from './cache.ts'
import type { ShareCheck } from './cache.ts'
import {
  DEFAULT_RADIUS_KM,
  explicitRadiusKm,
  hasGeoCoords,
  RADIUS_OPTIONS,
} from './events/filter.ts'
import { CACHEABLE_PAGE_SIZES, encodeCursor } from './events/page.ts'
import { queryTokens } from './events/text.ts'
import type { CacheablePageSize, FeedCursor } from './events/page.ts'
import type { EventFilters, FacetRequest } from '@onandon/events-contracts'

// A public read's cache key is built from query input, so the values a shared
// entry is written for have to be the ones this app's own readers ask for:
// every other value a caller can invent is otherwise a page in redis that no
// viewer reads again. An unshared key is still answered and still coalesced,
// just from the bounded in-process layer alone.
//
// Typed text is the exception, since nothing identifies a search as one we
// issued: it is folded to the form the reader matches on, capped in length and
// in tokens, and an invented value buys an entry only once it matched
// something. A short `q` is prefix-matched, so it matches plenty: one request
// still writes at most one entry, and holding down how many requests a caller
// may make is a separate job from keying them.

const TEXT_MAX = 128

// One tag, not a selection of them: tags are matched by overlap, so every
// combination containing a real one answers with rows, and the combinations
// outnumber the tags. A second one is answered, just not shared.
const SHAREABLE_TAGS_MAX = 1

const MODES: ReadonlySet<string> = new Set(EVENT_MODES)

// A search is prefix-matched, so each token widens what the next can be keyed
// against. Past a handful it is no longer a search a second viewer types.
const SHAREABLE_TOKENS_MAX = 4

// Every field spelled out, so a filter added to the type fails here rather than
// keying two different searches the same.
type FilterKey = { [K in keyof Required<EventFilters>]: EventFilters[K] }

// Folded rather than refused: the store lowercases and trims the text filters
// it matches whole, so two spellings are one answer and belong under one key.
function fold(value: string | undefined): string | undefined {
  return value?.trim().toLowerCase()
}

// A search reaches the reader through nothing but its tokens, so the tokens are
// the key: every spelling that tokenizes the same is the same page. Sorted and
// deduped, because the tsquery they build is an `and` of prefixes.
function foldQuery(value: string | undefined): string | null | undefined {
  const tokens = value === undefined ? [] : queryTokens(value)
  if (tokens.length === 0) return undefined
  const folded = [...new Set(tokens)].sort()
  return folded.length > SHAREABLE_TOKENS_MAX ? null : folded.join(' ')
}

type GeoKey = Pick<FilterKey, 'lat' | 'lng' | 'radius'>

const NO_GEO: GeoKey = { lat: undefined, lng: undefined, radius: undefined }

function admitGeo(f: EventFilters): GeoKey | null {
  if (!hasGeoCoords(f)) return NO_GEO
  // The gate every other geo entry point applies: nowhere on earth is nowhere
  // a viewer asks about twice.
  if (!usableGridCoords(f.lat, f.lng)) return null
  if (f.lat !== gridCoord(f.lat) || f.lng !== gridCoord(f.lng)) return null
  const radius = explicitRadiusKm(f)
  if (radius !== undefined && !RADIUS_OPTIONS.includes(radius)) return null
  return {
    lat: f.lat,
    lng: f.lng,
    // The default is what the absence of a radius already means.
    radius: radius === DEFAULT_RADIUS_KM ? undefined : radius,
  }
}

export function admitFilters(f: EventFilters): FilterKey | null {
  if ((f.tag?.length ?? 0) > SHAREABLE_TAGS_MAX) return null
  // `location` is matched as a substring, so every substring of a value the
  // picker offers answers with the same rows under a key of its own, and no
  // folding collapses them. Answered, never shared.
  if (f.location !== undefined) return null
  const texts = [f.q, f.mode, f.artist, ...(f.tag ?? [])]
  if (texts.some((value) => value !== undefined && value.length > TEXT_MAX)) {
    return null
  }
  const q = foldQuery(f.q)
  if (q === null) return null
  const mode = fold(f.mode)
  // An enum, so a value outside it matches nothing and is a key of its own.
  if (mode !== undefined && !MODES.has(mode)) return null
  const geo = admitGeo(f)
  if (!geo) return null
  return {
    q,
    location: undefined,
    mode,
    artist: fold(f.artist),
    tag: f.tag?.map((tag) => tag.toLowerCase()).sort(),
    // A label no read filters on, so its value never reaches the key.
    city: undefined,
    ...geo,
  }
}

// An answer with no rows earns an entry only where the filters that asked for
// it come from a small set: nothing tells an invented text value from a typed
// one, and a coordinate names one of a hundred million cells, so those wait
// until they match something. What is left is the mode enum and no filter at
// all, which every viewer of an empty index asks for.
export function sharesEmptyAnswer(f: EventFilters): boolean {
  if (admitFilters(f) === null) return false
  return !f.q && !f.artist && !f.tag && !hasGeoCoords(f)
}

export type CacheAdmission = {
  params: unknown[]
  /**
   * false for a key outside the space we issue: no entry is shared for it.
   * A thunk where a cursor has to be checked, which only a write depends on.
   */
  shared: ShareCheck
}

export type PageAdmission = CacheAdmission & {
  /** Admits the cursor this page minted, so the page after it is shareable. */
  issue: (nextCursor: string | null) => Promise<void>
}

// `facetRequestOf` clamps a limit into range rather than refusing it, so every
// size in that range is a key; these are the two the pickers ask for.
const SHAREABLE_FACET_LIMITS: readonly number[] = [
  DEFAULT_FACET_LIMIT,
  MAX_FACET_LIMIT,
]

export function admitFacetRequest(request: FacetRequest): CacheAdmission {
  const { facet, q, limit } = request
  const folded = foldQuery(q)
  const shared =
    folded !== null &&
    q.length <= TEXT_MAX &&
    SHAREABLE_FACET_LIMITS.includes(limit)
  return {
    params: shared ? [facet, folded, limit] : [facet, q, limit],
    shared,
  }
}

export function admitMapFilters(filters: EventFilters): CacheAdmission {
  const admitted = admitFilters(filters)
  return admitted
    ? { params: [admitted], shared: true }
    : { params: [filters], shared: false }
}

function admitLimit(limit: number): CacheablePageSize | null {
  return CACHEABLE_PAGE_SIZES.find((size) => size === limit) ?? null
}

const NOTHING_TO_ISSUE = () => Promise.resolve()

function admitPage(
  scope: unknown[] | null,
  unshared: unknown[],
  resume: FeedCursor | null,
): PageAdmission {
  // The canonical form, not the string as it arrived: a cursor addresses the
  // page its decoded key names, so a re-spelling of one we issued is not a new
  // page and must not key as one.
  const cursor = resume ? encodeCursor(resume) : null
  if (!scope) {
    return {
      params: [...unshared, cursor],
      shared: false,
      issue: NOTHING_TO_ISSUE,
    }
  }
  // Memoized: the write and the announce both read it, and neither may pay for
  // it twice nor pay at all where nothing is written.
  let checked: Promise<boolean> | undefined
  const shared: ShareCheck = cursor
    ? () => (checked ??= wasIssued([...scope, cursor]))
    : true
  return {
    params: [...scope, cursor],
    shared,
    // Only a page admitted itself may admit the next: announcing from a
    // refused one would let a forged cursor mint a chain of its own.
    issue: (nextCursor) =>
      nextCursor === null
        ? Promise.resolve()
        : announceIssued([...scope, nextCursor], shared),
  }
}

export function admitFeedPage(
  filters: EventFilters,
  limit: number,
  resume: FeedCursor | null,
): PageAdmission {
  const admitted = admitFilters(filters)
  const size = admitLimit(limit)
  return admitPage(
    admitted && size !== null ? ['feedPage', admitted, size] : null,
    ['feedPage', filters, limit],
    resume,
  )
}

export function admitVenuePage(
  did: string,
  limit: number,
  resume: FeedCursor | null,
): PageAdmission {
  const size = admitLimit(limit)
  return admitPage(
    size === null ? null : ['venueEvents', did, size],
    ['venueEvents', did, limit],
    resume,
  )
}
