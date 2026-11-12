// Shared normalization for user-supplied filter params. Trims, drops empties,
// and treats the UI's "all" Select sentinel as unset so the same rule applies
// at the route boundary and inside server functions.
//
// Non-string scalars have to be accepted, not discarded: the router parses
// search params with JSON.parse, so `?lat=52.51`, `?radius=25`, `?q=2026` and
// `?tag=123` all arrive as numbers and `?q=true` as a boolean. Rejecting
// those by type dropped them from the validated search, which the router then
// wrote back to the URL — geo filtering (lat/lng/radius) could never survive
// a navigation, and searching for a year cleared the box.
export function cleanParam(value: unknown): string | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : undefined
  }
  if (typeof value === 'boolean') return String(value)
  if (typeof value !== 'string') return undefined
  const v = value.trim()
  return v && v !== 'all' ? v : undefined
}

// Numeric companion to cleanParam: a user-supplied value coerced to a finite
// number, or undefined when absent or unparseable. Only numbers and strings
// are candidates — `Number()` over anything else is a trap, turning `?lat=[]`
// into 0 and `?lat=[52.5]` into 52.5 rather than rejecting both.
export function numberParam(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined
  }
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const n = Number(trimmed)
  return Number.isFinite(n) ? n : undefined
}
