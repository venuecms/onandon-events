import { describe, expect, it } from 'vitest'
import { PUBLIC_CACHE_HEADERS } from './public-cache.ts'

// The policy is the thing to pin, not the mechanism: whichever host applies
// it, the browser must be told to revalidate while the CDN holds the copy.
describe('the public cache policy', () => {
  it('lets the CDN hold a copy and revalidate behind it', () => {
    expect(PUBLIC_CACHE_HEADERS['cdn-cache-control']).toBe(
      'public, s-maxage=30, stale-while-revalidate=120',
    )
  })

  // `stale-while-revalidate` is not shared-cache-scoped, so it must not be on
  // the header a browser reads — it would serve its own expired copy for the
  // full window, including on an explicit reload.
  it('leaves the browser no stale window of its own', () => {
    expect(PUBLIC_CACHE_HEADERS['cache-control']).toBe(
      'public, max-age=0, must-revalidate',
    )
    expect(PUBLIC_CACHE_HEADERS['cache-control']).not.toContain(
      'stale-while-revalidate',
    )
  })

  it('names only the two headers, so nothing rides along unread', () => {
    expect(Object.keys(PUBLIC_CACHE_HEADERS).sort()).toEqual([
      'cache-control',
      'cdn-cache-control',
    ])
  })
})
