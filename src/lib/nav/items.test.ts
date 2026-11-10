import { describe, expect, it } from 'vitest'
import { toUrlFilters } from '#/lib/events/filter'
import { BOTTOM_NAV, HEADER_NAV, SEARCH_AWARE_PATHS, tabSearch } from './items'

// VEN-990: the phone nav. The bottom bar is the only nav a phone gets — the
// header's tab row hides below lg — so every destination that matters has to
// be down there, and nothing in it may be a dead placeholder.
describe('BOTTOM_NAV', () => {
  it('leads with For You, then Activity, and ends on Search', () => {
    // For You is `/` (VEN-975), not the old /events listing. Search sits last
    // on both rows (VEN-1000): the listing is a search page, so it is the
    // row's end rather than a destination between the personal tabs.
    expect(BOTTOM_NAV.map(({ to, label }) => ({ to, label }))).toEqual([
      { to: '/', label: 'For You' },
      { to: '/activity', label: 'Activity' },
      { to: '/saved', label: 'Saved' },
      { to: '/map', label: 'Map' },
      { to: '/events', label: 'Search' },
    ])
  })

  it('carries Saved, because this bar is the whole nav on a phone', () => {
    // The header's tab row is `hidden lg:flex`, so a destination that exists
    // only up there is unreachable on the device most viewers are on.
    expect(BOTTOM_NAV.map((item) => item.to)).toContain('/saved')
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
  it('runs For You · Saved · Map · Search, with Search last', () => {
    // VEN-1000: "All Events" was a misnomer for a page whose whole body is a
    // search box and its results, so it is Search now — and it moves to the
    // end of the row, after the viewer's own tabs. (The box was flanked by
    // facet pickers until VEN-1081 removed them.)
    expect(HEADER_NAV.map(({ to, label }) => ({ to, label }))).toEqual([
      { to: '/', label: 'For You' },
      { to: '/saved', label: 'Saved' },
      { to: '/map', label: 'Map' },
      { to: '/events', label: 'Search' },
    ])
  })

  it('calls the listing the same thing on both rows', () => {
    // The bottom bar has said "Search" since VEN-990 while the header said
    // "All Events" — one page, two names, which is the drift the shared model
    // exists to prevent.
    const label = (row: ReadonlyArray<{ to: string; label: string }>) =>
      row.find((item) => item.to === '/events')?.label
    expect(label(HEADER_NAV)).toBe('Search')
    expect(label(BOTTOM_NAV)).toBe(label(HEADER_NAV))
  })

  it('agrees with the bottom bar about where the shared tabs sit', () => {
    // The two rows are not the same list — Activity is phone-only, since it is
    // a column beside For You from lg up — but every destination they share
    // has to appear in the same order, or crossing the breakpoint swaps two
    // tabs under the viewer's thumb. Asserted as the subsequence rather than
    // as two literal arrays, so adding a row-specific tab stays legal and
    // reordering a shared one does not.
    const bottom = BOTTOM_NAV.map((item) => item.to)
    const shared = bottom.filter((to) =>
      HEADER_NAV.some((item) => item.to === to),
    )
    expect(HEADER_NAV.map((item) => item.to)).toEqual(shared)
  })

  it('points Saved at a route of its own, not at a placeholder', () => {
    // It rendered as a muted `<span title="Coming soon">` outside the model
    // until VEN-1000, which is why membership is asserted here and the
    // absence of the placeholder is asserted over the header's source.
    const saved = HEADER_NAV.find((item) => item.label === 'Saved')
    expect(saved?.to).toBe('/saved')
    expect(saved?.carriesSearch).toBe(false)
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

  it('never carries params into For You, Activity or Saved', () => {
    expect(carried.get('/')).toBe(false)
    expect(carried.get('/activity')).toBe(false)
    // /saved declares no validateSearch, so a carried filter would be a param
    // nothing reads riding along on every tab switch out of the listing.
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

describe('the Search tab', () => {
  // Both rows now, not the phone's alone: the header tab reads "Search" too
  // since VEN-1000, and the two rows render from one model.
  const tabs = [HEADER_NAV, BOTTOM_NAV].map((row) =>
    row.find((item) => item.label === 'Search'),
  )

  it('goes straight to the listing, not through the /search redirect', () => {
    // The alias would push a history entry its own redirect then replaces, so
    // Back from the listing looks dead — and no tab would be lit on the page
    // it lands on.
    for (const search of tabs) {
      expect(search?.to).toBe('/events')
      expect(search?.carriesSearch).toBe(true)
    }
  })

  it('lights on the listing only, not on every event under it', () => {
    // /events/$did/$rkey is nested under this path, and a tab called Search
    // lit while the viewer reads one event is a claim about where they are
    // that is plainly wrong.
    for (const search of tabs) expect(search?.exact).toBe(true)
  })
})

describe('the Saved tab', () => {
  const tabs = [HEADER_NAV, BOTTOM_NAV].map((row) =>
    row.find((item) => item.label === 'Saved'),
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
    expect(tabSearch(tab('/map'))).toBe(toUrlFilters)
  })

  // For You carried the location params alone until VEN-1085, and only for a
  // signed-in viewer. There is no location in a URL to carry now: it rides
  // the store to every tab, including the ones that read no filters at all.
  it('carries nothing to For You, whose location rides the store', () => {
    expect(tabSearch(tab('/'))).toBeUndefined()
  })

  it('carries nothing to a tab with no feed to filter', () => {
    expect(tabSearch(tab('/saved'))).toBeUndefined()
  })
})
