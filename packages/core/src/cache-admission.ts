import { gridCoord } from '@onandon/events-contracts/primitives'
import { announceIssued, wasIssued } from './cache.ts'
import {
  DEFAULT_RADIUS_KM,
  explicitRadiusKm,
  hasGeoCoords,
  RADIUS_OPTIONS,
} from './events/filter.ts'
import { CACHEABLE_PAGE_SIZES, encodeCursor } from './events/page.ts'
import type { FeedCursor } from './events/page.ts'
import type { EventFilters } from '@onandon/events-contracts'

// A public read's cache key is built from query input, so the values admitted
// have to be the ones this app's own readers ask for: every other value a
// caller can invent is otherwise a full page in redis that no viewer reads
// again. Admitted means the key carries it; anything else is answered from the
// store and written nowhere.
//
// Typed text is the exception, since nothing identifies a search as one we
// issued: it is folded and length-capped here, and the rate limiter is what
// bounds how many of them one caller can write.

const TEXT_MAX = 128

// Past a handful, a tag selection is one no second viewer makes.
const CACHEABLE_TAGS_MAX = 8

// Folded rather than refused: the store lowercases and trims every text filter
// it matches on, so two spellings are one answer and belong under one key.
function fold(value: string | undefined): string | undefined {
  return value?.trim().toLowerCase()
}

export function admitFilters(f: EventFilters): EventFilters | null {
  if ((f.tag?.length ?? 0) > CACHEABLE_TAGS_MAX) return null
  const texts = [f.q, f.location, f.mode, f.artist, ...(f.tag ?? [])]
  if (texts.some((value) => value !== undefined && value.length > TEXT_MAX)) {
    return null
  }
  // `city` is a label no reader filters on, so its value never reaches the key.
  const admitted: EventFilters = {
    q: fold(f.q),
    location: fold(f.location),
    mode: fold(f.mode),
    artist: fold(f.artist),
    tag: f.tag?.map((tag) => tag.toLowerCase()).sort(),
  }
  if (!hasGeoCoords(f)) return admitted
  if (f.lat !== gridCoord(f.lat) || f.lng !== gridCoord(f.lng)) return null
  const radius = explicitRadiusKm(f)
  if (radius !== undefined && !RADIUS_OPTIONS.includes(radius)) return null
  return {
    ...admitted,
    lat: f.lat,
    lng: f.lng,
    // A radius sizes a circle only alongside coordinates, and the default is
    // what its absence already means.
    ...(radius !== undefined && radius !== DEFAULT_RADIUS_KM && { radius }),
  }
}

export function admitMapFilters(filters: EventFilters): unknown[] | null {
  const admitted = admitFilters(filters)
  return admitted && [admitted]
}

function admitLimit(limit: number): number | null {
  return CACHEABLE_PAGE_SIZES.includes(limit) ? limit : null
}

export type PageAdmission = {
  /** null for a request outside the key space we issue. */
  params: unknown[] | null
  /** Admits the cursor this page minted, so the page after it is cacheable. */
  issue: (nextCursor: string | null) => Promise<void>
}

const UNCACHEABLE: PageAdmission = {
  params: null,
  issue: () => Promise.resolve(),
}

async function admitPage(
  scope: unknown[] | null,
  resume: FeedCursor | null,
): Promise<PageAdmission> {
  if (!scope) return UNCACHEABLE
  // The canonical form, not the string as it arrived: a cursor addresses the
  // page its decoded key names, so a re-spelling of one we issued is not a new
  // page and must not key as one.
  const cursor = resume ? encodeCursor(resume) : null
  if (cursor && !(await wasIssued([...scope, cursor]))) return UNCACHEABLE
  return {
    params: [...scope, cursor],
    issue: (next) =>
      next ? announceIssued([...scope, next]) : Promise.resolve(),
  }
}

export function admitFeedPage(
  filters: EventFilters,
  limit: number,
  resume: FeedCursor | null,
): Promise<PageAdmission> {
  const admitted = admitFilters(filters)
  const size = admitLimit(limit)
  const scope = admitted && size !== null ? ['feedPage', admitted, size] : null
  return admitPage(scope, resume)
}

export function admitVenuePage(
  did: string,
  limit: number,
  resume: FeedCursor | null,
): Promise<PageAdmission> {
  const size = admitLimit(limit)
  return admitPage(size === null ? null : ['venueEvents', did, size], resume)
}
