import { describe, expect, it } from 'vitest'
import { BOTTOM_NAV, HEADER_NAV, SEARCH_AWARE_PATHS } from './items'

// VEN-990: the phone nav. The bottom bar is the only nav a phone gets — the
// header's tab row hides below lg — so every destination that matters has to
// be down there, and nothing in it may be a dead placeholder.
describe('BOTTOM_NAV', () => {
  it('leads with For You, then Activity', () => {
    // For You is `/` (VEN-975), not the old /events listing.
    expect(BOTTOM_NAV.map(({ to, label }) => ({ to, label }))).toEqual([
      { to: '/', label: 'For You' },
      { to: '/activity', label: 'Activity' },
      { to: '/events', label: 'Search' },
      { to: '/map', label: 'Map' },
    ])
  })

  it('includes Map', () => {
    expect(BOTTOM_NAV.map((item) => item.to)).toContain('/map')
  })

  it('drops the unwired Connections and Add Event tabs', () => {
    const labels = BOTTOM_NAV.map((item) => item.label)
    expect(labels).not.toContain('Connections')
    expect(labels).not.toContain('Add Event')
  })

  it('points every tab at a real route', () => {
    for (const item of BOTTOM_NAV) {
      expect(item.to.startsWith('/')).toBe(true)
      expect(item.label.length).toBeGreaterThan(0)
    }
  })
})

describe('HEADER_NAV', () => {
  // Paths as well as labels: a tab pointing somewhere else is the regression
  // that reads right in the markup and takes the viewer somewhere wrong.
  it('keeps the desktop tab row at For You · All Events · Map', () => {
    expect(HEADER_NAV.map(({ to, label }) => ({ to, label }))).toEqual([
      { to: '/', label: 'For You' },
      { to: '/events', label: 'All Events' },
      { to: '/map', label: 'Map' },
    ])
  })
})

// All Events and Map read the same filter params, so moving between them
// carries the current search across instead of silently resetting it. For You
// and Activity take no params.
describe('carriesSearch', () => {
  const carried = new Map(
    [...HEADER_NAV, ...BOTTOM_NAV].map((item) => [item.to, item.carriesSearch]),
  )

  it('is set on the filter-reading routes', () => {
    expect(carried.get('/events')).toBe(true)
    expect(carried.get('/map')).toBe(true)
  })

  it('never carries params into For You or Activity', () => {
    expect(carried.get('/')).toBe(false)
    expect(carried.get('/activity')).toBe(false)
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

// The router compares the link's params against the location's to decide
// whether a tab is lit, and the two forms disagree: the location holds
// `?q=2026` as the parsed number, the link as the validated string. Every
// tab here is identified by its path alone, so none of them opt in.
describe('activeOptions', () => {
  it('never lets the filter params decide, on either row', () => {
    for (const item of [...HEADER_NAV, ...BOTTOM_NAV]) {
      expect(item.activeOptions.includeSearch).toBe(false)
    }
  })

  it('carries the exact flag through', () => {
    const search = BOTTOM_NAV.find((item) => item.label === 'Search')
    expect(search?.activeOptions.exact).toBe(true)
    const forYou = BOTTOM_NAV.find((item) => item.label === 'For You')
    expect(forYou?.activeOptions.exact).toBe(false)
  })
})

describe('the phone Search tab', () => {
  const search = BOTTOM_NAV.find((item) => item.label === 'Search')

  it('goes straight to the listing, not through the /search redirect', () => {
    // The alias would push a history entry its own redirect then replaces, so
    // Back from the listing looks dead — and no tab would be lit on the page
    // it lands on.
    expect(search?.to).toBe('/events')
    expect(search?.carriesSearch).toBe(true)
  })

  it('lights on the listing only, not on every event under it', () => {
    expect(search?.exact).toBe(true)
  })
})
