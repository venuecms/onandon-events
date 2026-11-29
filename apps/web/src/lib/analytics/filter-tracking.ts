import { hasActiveFilters, toEventFilters } from '#/lib/events/filter'
import type { EventFilters } from '#/lib/events/types'

// When to report an `events filtered` event, as a pure state machine.

export type FilterIntent =
  { kind: 'patch'; patch: Partial<EventFilters> } | { kind: 'clear' }

export type FilterTracking = {
  // The requested filter change, until a resolve settles it.
  intent: FilterIntent | null
}

export const INITIAL_FILTER_TRACKING: FilterTracking = { intent: null }

// Over the raw filters, not the reported payload: the payload buckets the
// query, so "jazz" then "funk" would look identical.
export function searchSignature(search: EventFilters): string {
  const entries = Object.entries(search) as Array<
    [string, string | number | string[] | undefined]
  >
  return entries
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${String(value)}`)
    .join('&')
}

// Distinguishes "the viewer changed a filter" from "the URL moved on its own"
// (back/forward). A plain "just applied" flag would latch on a no-op apply.
export function intentLanded(
  intent: FilterIntent,
  search: EventFilters,
): boolean {
  if (intent.kind === 'clear') return !hasActiveFilters(search)
  const normalized = toEventFilters(intent.patch)
  const keys = Object.keys(intent.patch) as Array<keyof EventFilters>
  return keys.every(
    (key) => JSON.stringify(normalized[key]) === JSON.stringify(search[key]),
  )
}

// Returns the state to hold until a resolve settles it.
export function requestFilters(
  state: FilterTracking,
  intent: FilterIntent,
  search: EventFilters,
): FilterTracking {
  // A no-op intent is not recorded (nothing would settle it, so it would latch
  // and report a later change), and leaves any in-flight intent alone.
  if (intentLanded(intent, search)) return state
  return { ...state, intent }
}

// Call only when the filters actually changed (see `searchSignature`): that
// is what lets an outstanding intent be spent either way.
export function resolveFilters(
  state: FilterTracking,
  search: EventFilters,
): { state: FilterTracking; report: boolean } {
  const intent = state.intent
  if (intent === null) return { state: { intent: null }, report: false }
  return { state: { intent: null }, report: intentLanded(intent, search) }
}
