import { describe, expect, it } from 'vitest'
import { toUrlFilters } from '#/lib/events/filter'
import { toMapSearch } from '#/lib/map/scope'
import { BOTTOM_NAV, HEADER_NAV, SEARCH_AWARE_PATHS, tabSearch } from './items'
import { en } from '#/lib/i18n/messages'
import type { PlainMessageKey } from '#/lib/i18n/messages'

describe('BOTTOM_NAV', () => {
  it('leads with For You, then Activity, and ends on Search', () => {
    expect(BOTTOM_NAV.map(({ to, labelKey }) => ({ to, labelKey }))).toEqual([
      { to: '/', labelKey: 'nav.forYou' },
      { to: '/activity', labelKey: 'nav.activity' },
      { to: '/saved', labelKey: 'nav.saved' },
      { to: '/map', labelKey: 'nav.map' },
      { to: '/events', labelKey: 'nav.search' },
    ])
  })

  it('carries Saved, because this bar is the whole nav on a phone', () => {
    expect(BOTTOM_NAV.map((item) => item.to)).toContain('/saved')
  })

  it('includes Map', () => {
    expect(BOTTOM_NAV.map((item) => item.to)).toContain('/map')
  })

  it('drops the unwired Connections and Add Event tabs', () => {
    const keys = BOTTOM_NAV.map((item) => item.labelKey)
    expect(keys).not.toContain('nav.connections')
    expect(keys).not.toContain('nav.addEvent')
  })

  it('points every tab at a real route', () => {
    for (const item of BOTTOM_NAV) {
      expect(item.to.startsWith('/')).toBe(true)
      expect(item.labelKey.length).toBeGreaterThan(0)
      expect(en[item.labelKey]).toBeTypeOf('string')
    }
  })
})

describe('HEADER_NAV', () => {
  it('runs For You · Saved · Map · Search, with Search last', () => {
    expect(HEADER_NAV.map(({ to, labelKey }) => ({ to, labelKey }))).toEqual([
      { to: '/', labelKey: 'nav.forYou' },
      { to: '/saved', labelKey: 'nav.saved' },
      { to: '/map', labelKey: 'nav.map' },
      { to: '/events', labelKey: 'nav.search' },
    ])
  })

  it('calls the listing the same thing on both rows', () => {
    const key = (
      row: ReadonlyArray<{ to: string; labelKey: PlainMessageKey }>,
    ) => row.find((item) => item.to === '/events')?.labelKey
    expect(key(HEADER_NAV)).toBe('nav.search')
    expect(key(BOTTOM_NAV)).toBe(key(HEADER_NAV))
  })

  it('agrees with the bottom bar about where the shared tabs sit', () => {
    const bottom = BOTTOM_NAV.map((item) => item.to)
    const shared = bottom.filter((to) =>
      HEADER_NAV.some((item) => item.to === to),
    )
    expect(HEADER_NAV.map((item) => item.to)).toEqual(shared)
  })

  it('points Saved at a route of its own, not at a placeholder', () => {
    const saved = HEADER_NAV.find((item) => item.labelKey === 'nav.saved')
    expect(saved?.to).toBe('/saved')
    expect(saved?.carriesSearch).toBe(false)
  })
})

describe('carriesSearch', () => {
  const carried = new Map(
    [...HEADER_NAV, ...BOTTOM_NAV].map((item) => [item.to, item.carriesSearch]),
  )

  it('is set on the filter-reading routes', () => {
    expect(carried.get('/events')).toBe(true)
    expect(carried.get('/map')).toBe(true)
  })

  it('never carries params into For You, Activity or Saved', () => {
    expect(carried.get('/')).toBe(false)
    expect(carried.get('/activity')).toBe(false)
    expect(carried.get('/saved')).toBe(false)
  })

  it('agrees with the list it is derived from', () => {
    expect([...SEARCH_AWARE_PATHS].sort()).toEqual(
      [...carried]
        .filter(([, value]) => value)
        .map(([to]) => to)
        .sort(),
    )
  })
})

describe('activeOptions', () => {
  it('never lets the filter params decide, on either row', () => {
    for (const item of [...HEADER_NAV, ...BOTTOM_NAV]) {
      expect(item.activeOptions.includeSearch).toBe(false)
    }
  })

  it('carries the exact flag through', () => {
    const search = BOTTOM_NAV.find((item) => item.labelKey === 'nav.search')
    expect(search?.activeOptions.exact).toBe(true)
    const forYou = BOTTOM_NAV.find((item) => item.labelKey === 'nav.forYou')
    expect(forYou?.activeOptions.exact).toBe(false)
  })
})

describe('the Search tab', () => {
  const tabs = [HEADER_NAV, BOTTOM_NAV].map((row) =>
    row.find((item) => item.labelKey === 'nav.search'),
  )

  it('goes straight to the listing, not through the /search redirect', () => {
    // The alias redirects, replacing its own history entry, so Back looks dead.
    for (const search of tabs) {
      expect(search?.to).toBe('/events')
      expect(search?.carriesSearch).toBe(true)
    }
  })

  it('lights on the listing only, not on every event under it', () => {
    for (const search of tabs) expect(search?.exact).toBe(true)
  })
})

describe('the Saved tab', () => {
  const tabs = [HEADER_NAV, BOTTOM_NAV].map((row) =>
    row.find((item) => item.labelKey === 'nav.saved'),
  )

  it('is on both rows, pointing at /saved', () => {
    for (const saved of tabs) expect(saved?.to).toBe('/saved')
  })

  it('lights on the page itself, with nothing nested to confuse it', () => {
    for (const saved of tabs) expect(saved?.exact ?? false).toBe(false)
  })
})

describe('tabSearch', () => {
  const tab = (to: string) => {
    const item = HEADER_NAV.find((candidate) => candidate.to === to)
    if (!item) throw new Error(`no ${to} tab`)
    return item
  }

  it('carries the whole search between the search-aware tabs', () => {
    expect(tabSearch(tab('/events'))).toBe(toUrlFilters)
    expect(tabSearch(tab('/map'))).toBe(toMapSearch)
  })

  it('keeps the map’s scope flag, which toUrlFilters would drop', () => {
    expect(
      tabSearch(tab('/map'))?.({ following: 1, q: 'drone' }),
    ).toMatchObject({
      following: true,
      q: 'drone',
    })
  })

  it('carries nothing to For You, whose location rides the store', () => {
    expect(tabSearch(tab('/'))).toBeUndefined()
  })

  it('carries nothing to a tab with no feed to filter', () => {
    expect(tabSearch(tab('/saved'))).toBeUndefined()
  })
})
