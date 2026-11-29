import { describe, expect, it } from 'vitest'
import { DEFAULT_FEED_VIEW, parseFeedView } from './feed-view'
import { FEED_VIEW_COOKIE } from './stored-feed-view'
import { readCookieValue } from '#/lib/events/location-selection'

describe('the stored feed view', () => {
  it('opens on the card grid', () => {
    expect(DEFAULT_FEED_VIEW).toBe('grid')
    expect(parseFeedView(null)).toBe('grid')
    expect(parseFeedView(undefined)).toBe('grid')
    expect(parseFeedView('')).toBe('grid')
  })

  it('reads the two shapes it writes', () => {
    expect(parseFeedView('grid')).toBe('grid')
    expect(parseFeedView('list')).toBe('list')
  })

  it('reads anything else as the default', () => {
    expect(parseFeedView('agenda')).toBe('grid')
    expect(parseFeedView('LIST')).toBe('grid')
    expect(parseFeedView('{"view":"list"}')).toBe('grid')
  })

  it('is a cookie name the reader can find in a header', () => {
    const header = `other=1; ${FEED_VIEW_COOKIE}=list; third=2`
    expect(readCookieValue(header, FEED_VIEW_COOKIE)).toBe('list')
    expect(FEED_VIEW_COOKIE).toMatch(/^[a-z-]+$/)
  })
})
