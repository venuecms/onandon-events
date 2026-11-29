import { describe, expect, it } from 'vitest'
import { cleanParam, numberParam } from './search.ts'

describe('cleanParam', () => {
  it('trims strings and drops empty ones', () => {
    expect(cleanParam(' techno ')).toBe('techno')
    expect(cleanParam('')).toBeUndefined()
    expect(cleanParam('   ')).toBeUndefined()
  })

  it('treats the Select "all" sentinel as unset', () => {
    expect(cleanParam('all')).toBeUndefined()
  })

  it('keeps numbers the router parsed out of the URL', () => {
    expect(cleanParam(52.5111)).toBe('52.5111')
    expect(cleanParam(25)).toBe('25')
    expect(cleanParam(0)).toBe('0')
    expect(cleanParam(-13.4)).toBe('-13.4')
  })

  it('keeps a numeric query or tag searchable', () => {
    expect(cleanParam(2026)).toBe('2026')
  })

  it('keeps booleans the router parsed out of the URL', () => {
    expect(cleanParam(true)).toBe('true')
    expect(cleanParam(false)).toBe('false')
  })

  it('drops values that are not scalars', () => {
    expect(cleanParam(undefined)).toBeUndefined()
    expect(cleanParam(null)).toBeUndefined()
    expect(cleanParam(['a'])).toBeUndefined()
    expect(cleanParam({ a: 1 })).toBeUndefined()
    expect(cleanParam(Number.NaN)).toBeUndefined()
    expect(cleanParam(Number.POSITIVE_INFINITY)).toBeUndefined()
  })
})

describe('numberParam', () => {
  it('coerces numeric input', () => {
    expect(numberParam('25')).toBe(25)
    expect(numberParam(25)).toBe(25)
  })

  it('drops absent and unparseable input', () => {
    expect(numberParam(undefined)).toBeUndefined()
    expect(numberParam(null)).toBeUndefined()
    expect(numberParam('')).toBeUndefined()
    expect(numberParam('   ')).toBeUndefined()
    expect(numberParam('abc')).toBeUndefined()
    expect(numberParam(Number.NaN)).toBeUndefined()
    expect(numberParam(Number.POSITIVE_INFINITY)).toBeUndefined()
  })

  it('rejects values Number() would coerce by surprise', () => {
    expect(numberParam([])).toBeUndefined()
    expect(numberParam([52.5])).toBeUndefined()
    expect(numberParam({})).toBeUndefined()
    expect(numberParam(true)).toBeUndefined()
  })
})
