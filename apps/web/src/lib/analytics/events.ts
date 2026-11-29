import {
  activeFilterCount,
  effectiveRadiusKm,
  hasGeoCoords,
} from '#/lib/events/filter'
import type { EventFilters } from '#/lib/events/types'
import type { RsvpStatus } from '#/lib/rsvp/types'

// `cleanParam` imposes no length limit, so a hand-typed `?tag=` can be huge.
export const FACET_VALUE_MAX = 120

export type QueryLength = 'none' | 'short' | 'medium' | 'long'

// A type alias, not an interface: only an alias is assignable to the
// `Record<string, unknown>` the capture sink takes.
export type FilterProperties = {
  city?: string
  location?: string
  tag?: string
  artist?: string
  mode?: string
  geo?: true
  radius_km?: number
  filter_count: number
  has_query: boolean
  query_length: QueryLength
}

// Payloads must never identify the viewer: there is no distinct_id under
// cookieless tracking. `did`/`rkey` identify a public calendar event.
export type AnalyticsEventMap = {
  'event save toggled': { did: string; rkey: string; saved: boolean }
  'venue follow toggled': { did: string; following: boolean }
  'starter pack followed': { pack: string; venues: number }
  'rsvp submitted': {
    did: string
    rkey: string
    status: RsvpStatus | 'cleared'
  }
  'events filtered': FilterProperties
  'sign in started': Record<string, never>
  'sign up started': { provider: string }
}

export type AnalyticsEventName = keyof AnalyticsEventMap

function facet(value: string | undefined): string | undefined {
  return value?.slice(0, FACET_VALUE_MAX)
}

// Buckets, not a length: the query applies per debounced keystroke, so an
// exact length would record typing speed.
function queryLength(q: string | undefined): QueryLength {
  if (!q) return 'none'
  if (q.length <= 3) return 'short'
  if (q.length <= 10) return 'medium'
  return 'long'
}

// The free-text query is reduced to presence and a length bucket; it never leaves the browser.
export function filterProperties(search: EventFilters): FilterProperties {
  // `city` alone or a half-specified `?lat=` narrows nothing, so neither counts as geo.
  const geo = hasGeoCoords(search)

  const props: FilterProperties = {
    filter_count: 0,
    has_query: Boolean(search.q),
    query_length: queryLength(search.q),
  }

  // Absent rather than undefined: PostHog shows undefined as a real "null" in breakdowns.
  if (search.location) props.location = facet(search.location)
  if (search.tag) props.tag = facet(search.tag.join(', '))
  if (search.artist) props.artist = facet(search.artist)
  if (search.mode) props.mode = facet(search.mode)
  if (geo) {
    props.geo = true
    if (search.city) props.city = facet(search.city)
    // The applied radius, not the raw param: `?radius=0` falls back.
    props.radius_km = effectiveRadiusKm(search)
  }

  props.filter_count = activeFilterCount(search)

  return props
}
