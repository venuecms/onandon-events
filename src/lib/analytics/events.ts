import { effectiveRadiusKm, hasGeoCoords } from '#/lib/events/filter'
import type { EventFilters } from '#/lib/events/types'
import type { RsvpStatus } from '#/lib/rsvp/types'

// The in-app controls offer indexed values (the tag cloud, the city picker),
// but the filters are URL state and `cleanParam` imposes no length limit —
// `?tag=<80KB>` is a URL anyone can type. Capped so a pathological value
// isn't re-sent on every filter change.
export const FACET_VALUE_MAX = 120

export type QueryLength = 'none' | 'short' | 'medium' | 'long'

// A type alias rather than an interface, and the same for AnalyticsEventMap's
// entries below: only an alias gets TypeScript's implicit index signature, so
// only an alias is assignable to the `Record<string, unknown>` the capture
// sink takes. An interface here would force a cast at the one place every
// event payload passes through.
export type FilterProperties = {
  city?: string
  location?: string
  tag?: string
  artist?: string
  mode?: string
  geo?: true
  radius_km?: number
  // How many distinct filters are narrowing the feed, so "how many people
  // use more than one filter" is one breakdown rather than a formula.
  filter_count: number
  has_query: boolean
  query_length: QueryLength
}

// Every event this app sends, with the properties it carries. One map so the
// taxonomy is reviewable in a single place, and so a typo in an event name
// is a failed typecheck rather than a second event in the PostHog UI that
// nobody notices for a month.
//
// Named in PostHog's house style — lowercase "object action", which is what
// their UI and docs assume. `$pageview` and `$pageleave` are not here: the
// SDK captures those itself (see config.ts).
//
// What is deliberately absent from every payload: anything identifying the
// viewer. There is no distinct_id to attach it to under cookieless tracking,
// and the point of these events is which *events and venues* draw interest.
// The `did`/`rkey` below are the publishing repo and record key of a public
// calendar event, not the viewer.
export type AnalyticsEventMap = {
  'event save toggled': { did: string; rkey: string; saved: boolean }
  'venue follow toggled': { did: string; following: boolean }
  // Onboarding follows a whole pack in one tap, so those follows do not go
  // through the single-venue toggle above. Reported as one event carrying
  // the confirmed count rather than N `venue follow toggled` events: the
  // pack is the thing that was chosen, and the tap is one decision.
  'starter pack followed': { pack: string; venues: number }
  'rsvp submitted': {
    did: string
    rkey: string
    status: RsvpStatus | 'cleared'
  }
  'events filtered': FilterProperties
  'sign in started': Record<string, never>
  // Which signup host was chosen from the sign-in screen (VEN-1068). The
  // provider slug only — like 'sign in started', never anything identifying
  // the viewer, and the handle doesn't exist yet anyway.
  'sign up started': { provider: string }
}

export type AnalyticsEventName = keyof AnalyticsEventMap

function facet(value: string | undefined): string | undefined {
  return value?.slice(0, FACET_VALUE_MAX)
}

// Three buckets, not a length: the search box applies on a 300ms-debounced
// keystroke, so an exact length turns one search into a histogram of how
// fast someone types. Three is enough to tell a tag-sized query from a
// sentence.
function queryLength(q: string | undefined): QueryLength {
  if (!q) return 'none'
  if (q.length <= 3) return 'short'
  if (q.length <= 10) return 'medium'
  return 'long'
}

// What an `events filtered` event carries, derived from the filters the route
// actually resolved off the URL.
//
// The facet values ride along because they are the signal worth having —
// they come from the store's facet index and describe public events. The
// free-text query does not: it is unbounded text typed by a person, and the
// shape of it (present, roughly how long) is all this needs to show that
// search is used at all.
export function filterProperties(search: EventFilters): FilterProperties {
  // Both coordinates or nothing — a half-specified `?lat=` narrows nothing,
  // and `city` alone is only the label the coordinates were chosen from, so
  // neither may count as a geo filter on its own.
  const geo = hasGeoCoords(search)

  const props: FilterProperties = {
    filter_count: 0,
    has_query: Boolean(search.q),
    query_length: queryLength(search.q),
  }

  // Assigned conditionally so an inactive filter is absent from the payload
  // rather than present as undefined — PostHog shows those as a real "null"
  // value in breakdowns.
  if (search.location) props.location = facet(search.location)
  if (search.tag) props.tag = facet(search.tag.join(', '))
  if (search.artist) props.artist = facet(search.artist)
  if (search.mode) props.mode = facet(search.mode)
  if (geo) {
    props.geo = true
    // Only alongside the coordinates: `city` is the *label* they were picked
    // from, not a filter of its own, and the feed never narrows by it. The
    // city picker always sets both, so a bare `?city=` is a hand-typed URL
    // that narrows nothing — reported as unfiltered, exactly like the
    // half-specified `?lat=` above.
    if (search.city) props.city = facet(search.city)
    // The radius the feed applied, not the raw param: `?radius=0` narrows
    // nothing and falls back, so reporting the param would claim a 0 km
    // search that never happened.
    props.radius_km = effectiveRadiusKm(search)
  }

  props.filter_count =
    (props.location ? 1 : 0) +
    (props.tag ? 1 : 0) +
    (props.artist ? 1 : 0) +
    (props.mode ? 1 : 0) +
    (geo ? 1 : 0) +
    (props.has_query ? 1 : 0)

  return props
}
