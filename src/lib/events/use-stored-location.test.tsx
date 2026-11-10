// @vitest-environment jsdom
//
// VEN-1085: the location lives in a cookie, so picking one is no longer a
// navigation — and a component that reads a cookie during render has nothing
// telling it to render again. This is the subscription that replaces the
// navigation, and what it has to get right is that a write reaches the feed
// at all, that the filters it produces are the ones the feed reads, and that
// rendering it does not loop (the snapshot is a string for that reason).
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import {
  clearLocationSelection,
  saveLocationSelection,
} from './location-selection'
import type * as LocationSelectionModule from './location-selection'
import type { ReactElement } from 'react'
import type { Root } from 'react-dom/client'
import type { EventFilters } from './types'

// readStoredLocationCookie is a createIsomorphicFn, whose branch is chosen at
// build time by the Start vite plugin. Vitest does not run that plugin, and
// the stub it falls back to resolves to the *server* branch — which would
// look for a request cookie that does not exist in a jsdom run and read every
// write below as "never chose". The client branch is what a browser runs and
// what these assertions are about, so it is wired up here by hand. (Its one
// line is `readLocationCookie`, straight off document.cookie — the same
// reader the writes go through.)
vi.mock('#/lib/events/stored-location', async () => {
  const actual = await vi.importActual<typeof LocationSelectionModule>(
    '#/lib/events/location-selection',
  )
  return { readStoredLocationCookie: () => actual.readLocationCookie() }
})

const { useLocatedFilters, useStoredLocation } =
  await import('./use-stored-location')

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

const STOCKHOLM = {
  kind: 'city',
  lat: 59.3293,
  lng: 18.0686,
  city: 'Stockholm',
} as const

let container: HTMLDivElement
let root: Root
// What the component under test rendered, per render, so a re-render that
// should not have happened is visible as an extra entry.
let renders: (EventFilters | null)[]

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
})

beforeEach(() => {
  // Each test starts with nothing chosen. jsdom keeps document.cookie across
  // tests in a file, and a leftover city would make the first assertion of
  // the next test pass for the wrong reason.
  clearLocationSelection()
  renders = []
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function render(element: ReactElement): void {
  act(() => root.render(element))
}

function Filters({ search }: { search: EventFilters }) {
  const filters = useLocatedFilters(search)
  renders.push(filters)
  return <output>{filters.city ?? 'Anywhere'}</output>
}

function Selection() {
  const selection = useStoredLocation()
  return <output>{selection === null ? 'never chose' : selection.kind}</output>
}

describe('useLocatedFilters', () => {
  it('locates the search with what the store holds', () => {
    saveLocationSelection({ ...STOCKHOLM, radiusKm: 100 })
    render(<Filters search={{ q: 'drone' }} />)
    expect(container.textContent).toBe('Stockholm')
    expect(renders.at(-1)).toEqual({
      q: 'drone',
      lat: 59.3293,
      lng: 18.0686,
      city: 'Stockholm',
      radius: 100,
    })
  })

  // The whole point of the subscription: a pick in the header has to reach
  // the feed, and there is no navigation left to carry it.
  it('re-renders with the new location when something picks one', () => {
    render(<Filters search={{}} />)
    expect(container.textContent).toBe('Anywhere')

    act(() => saveLocationSelection(STOCKHOLM))
    expect(container.textContent).toBe('Stockholm')
    expect(renders.at(-1)?.lat).toBe(59.3293)

    // And a clear takes it away again, rather than leaving the feed filtered
    // by a location the control no longer shows.
    act(() => saveLocationSelection({ kind: 'anywhere' }))
    expect(container.textContent).toBe('Anywhere')
    expect(renders.at(-1)).toEqual({})
  })

  // A parsed selection is a fresh object on every read, so returning one as
  // the snapshot would re-render forever. The snapshot is the cookie string;
  // this is what asserts it stays that way.
  it('renders once per real change, not once per announcement', () => {
    saveLocationSelection(STOCKHOLM)
    render(<Filters search={{}} />)
    const before = renders.length

    // An announcement with nothing behind it (the same selection written
    // again) must not produce a render: the string is identical.
    act(() => saveLocationSelection(STOCKHOLM))
    expect(renders.length).toBe(before)

    act(() => saveLocationSelection({ ...STOCKHOLM, radiusKm: 250 }))
    expect(renders.length).toBe(before + 1)
    expect(renders.at(-1)?.radius).toBe(250)
  })

  // The identity of the merged object is what the query key and the map's
  // camera token are built from, so a render that changed nothing must not
  // produce a new one.
  it('keeps the filters it returns stable across renders', () => {
    saveLocationSelection(STOCKHOLM)
    const search = { q: 'drone' }
    render(<Filters search={search} />)
    render(<Filters search={search} />)
    expect(renders.length).toBeGreaterThan(1)
    expect(renders.at(-1)).toBe(renders.at(0))
  })
})

// The other tab. One cookie for the browser, not one per tab, and no event
// fires when another tab writes it — so a tab left open would go on
// filtering by the location it last read and flip at whatever unrelated
// re-render came next. Coming back into view is when it re-reads.
describe('a location another tab picked', () => {
  // A write from outside this tab: straight to the cookie, with none of the
  // in-process announcing a write through the store would do.
  function otherTabPicks(selection: unknown) {
    document.cookie = `atoll_location=${encodeURIComponent(
      JSON.stringify(selection),
    )}; path=/`
  }

  it('arrives when the tab is looked at again', () => {
    saveLocationSelection(STOCKHOLM)
    render(<Filters search={{}} />)
    expect(container.textContent).toBe('Stockholm')

    otherTabPicks({ kind: 'city', lat: 55.6, lng: 13, city: 'Malmö' })
    expect(container.textContent).toBe('Stockholm')

    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(container.textContent).toBe('Malmö')
  })

  it('leaves the tab alone when nothing changed', () => {
    saveLocationSelection(STOCKHOLM)
    render(<Filters search={{}} />)
    const before = renders.length
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    act(() => window.dispatchEvent(new Event('focus')))
    expect(renders.length).toBe(before)
  })
})

// A browser that will not keep a cookie — a sandboxed iframe, a profile set
// to block site data. Before VEN-1085 a pick there still filtered the visit,
// because it went onto the URL; the store is the only place it can go now, so
// an unstuck write has to hold somewhere or the control does nothing at all.
describe('where the cookie does not stick', () => {
  // An own property over jsdom's own accessor on Document.prototype, so
  // deleting it afterwards hands the real one back.
  beforeEach(() => {
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: () => '',
      set: () => {
        throw new Error('blocked')
      },
    })
  })

  afterEach(() => {
    delete (document as unknown as { cookie?: unknown }).cookie
  })

  // The sharp case: a cookie from a session when writes still worked, which
  // is readable while new writes are dropped. The held write has to answer
  // first, or every pick the viewer makes is shadowed by the stale one.
  it('answers with the held write over a readable stale cookie', () => {
    // Written before the block goes up — the outer beforeEach has already
    // replaced document.cookie, so this is a readable value that cannot be
    // overwritten.
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: () =>
        `atoll_location=${encodeURIComponent(JSON.stringify(STOCKHOLM))}`,
      set: () => {
        throw new Error('blocked')
      },
    })
    render(<Filters search={{}} />)
    expect(container.textContent).toBe('Stockholm')

    act(() =>
      saveLocationSelection({
        kind: 'city',
        lat: 55.6,
        lng: 13,
        city: 'Malmö',
      }),
    )
    expect(container.textContent).toBe('Malmö')
  })

  it('holds the pick for the document, and the feed follows it', () => {
    render(<Filters search={{ q: 'drone' }} />)
    expect(container.textContent).toBe('Anywhere')
    act(() => saveLocationSelection(STOCKHOLM))
    expect(container.textContent).toBe('Stockholm')
    expect(renders.at(-1)?.lat).toBe(59.3293)
    // And the way out still works, rather than the clear being the one write
    // that cannot be held.
    act(() => saveLocationSelection({ kind: 'anywhere' }))
    expect(container.textContent).toBe('Anywhere')
    expect(renders.at(-1)).toEqual({ q: 'drone' })
  })
})

describe('useStoredLocation', () => {
  it('tells "never chose" and an explicit Anywhere apart', () => {
    render(<Selection />)
    expect(container.textContent).toBe('never chose')
    act(() => saveLocationSelection({ kind: 'anywhere' }))
    expect(container.textContent).toBe('anywhere')
    act(() => saveLocationSelection(STOCKHOLM))
    expect(container.textContent).toBe('city')
  })
})
