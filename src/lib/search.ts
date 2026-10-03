// Shared normalization for user-supplied filter params. Trims, drops empties,
// and treats the UI's "all" Select sentinel as unset so the same rule applies
// at the route boundary and inside server functions.
export function cleanParam(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const v = value.trim()
  return v && v !== 'all' ? v : undefined
}

// Numeric companion to cleanParam: a user-supplied value coerced to a finite
// number, or undefined when absent or unparseable.
export function numberParam(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}
