// @vitest-environment jsdom
//
// VEN-1063: who gets the location explainer is a pure function with its own
// suite, and the dialog's copy and buttons have theirs. What is left — and
// what this covers — is the wiring between them in the one control that
// writes a location: that the dialog opens on arrival, that picking Near Me
// re-opens it, and above all that nothing here reaches
// navigator.geolocation until the viewer has agreed.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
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
  LOCATION_COOKIE,
  readLocationSelection,
  saveLocationSelection,
} from '#/lib/events/location-selection'
import type * as LocationSelectionModule from '#/lib/events/location-selection'
import type { ReactElement } from 'react'
import type { Root } from 'react-dom/client'

// Stockholm, at the precision geoFilterPatch writes.
const LOCATED = { latitude: 59.33, longitude: 18.06 }

const mocks = vi.hoisted(() => ({
  // Typed by its calls, not just its return: the grant assertion below reads
  // the search updater out of `mock.calls`, which an untyped vi.fn() records
  // as an empty tuple.
  navigate: vi.fn<
    (options: {
      to?: string
      search: (prev: Record<string, unknown>) => Record<string, unknown>
    }) => Promise<void>
  >(() => Promise.resolve()),
  // Shaped like the real router state, because that is what the selectors
  // below are written against — and mutable, so a test can swap in a located
  // search or a route the control hides on.
  location: { pathname: '/events', search: {} },
}))

// The control is router primitives plus a server function, and both throw
// outside their providers — the same stand-in posture as site-header.test.
// `useRouterState` takes a selector, so the fake state has to be shaped like
// the real one rather than returning a bare value.
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ navigate: mocks.navigate }),
  useRouterState: <T,>({
    select,
  }: {
    select: (state: { location: typeof mocks.location }) => T
  }): T => select({ location: mocks.location }),
}))
// Reaches the Postgres store; the city list is not what these tests read.
vi.mock('#/lib/events/functions', () => ({
  fetchFacetOptions: () => Promise.resolve([]),
}))
// Its own suite (radius-select.test), and it needs layout to open.
vi.mock('#/components/radius-select', () => ({ RadiusSelect: () => null }))
// readStoredLocationCookie is a createIsomorphicFn, whose branch is chosen at
// build time by the Start vite plugin. Vitest does not run that plugin, and
// the stub it falls back to resolves to the *server* branch — which would
// look for a request cookie that does not exist in a jsdom run, and read
// every stored selection below as "never chose". The client branch is what a
// browser runs and what these assertions are about, so it is wired up here
// by hand. (Its one line is `readLocationCookie`, straight off
// document.cookie — the same reader the writes below go through.)
vi.mock('#/lib/events/stored-location', async () => {
  const actual = await vi.importActual<typeof LocationSelectionModule>(
    '#/lib/events/location-selection',
  )
  return { readStoredLocationCookie: () => actual.readLocationCookie() }
})
// PostHog, which has no business in a jsdom run. The wrapper is pass-through
// by contract, so the control's own navigate is what the assertions read.
vi.mock('#/lib/analytics/use-tracked-filters', () => ({
  useTrackedFilters: (
    _search: unknown,
    onApply: (patch: unknown) => void,
    onClear: () => void,
  ) => ({ apply: onApply, clear: onClear }),
}))

const { CityFilter } = await import('./city-filter')

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

// This jsdom hands out a bare object for `window.localStorage` — no getItem,
// no setItem. client-prefs swallows that (every storage failure degrades to
// "unset", by design), which would quietly turn the once-per-device flag into
// a no-op and let the arrival assertions pass for the wrong reason. So the
// one preference these tests turn on gets somewhere real to live, through the
// same property the code under test reads.
const store = new Map<string, string>()
const localStore = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
  clear: () => store.clear(),
}

// Every call the control could make to the browser's geolocation, recorded
// rather than performed — the central assertion of this file is about when
// this is and is not called.
const getCurrentPosition = vi.fn()

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition },
  })
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: localStore,
  })
})

let root: Root | null = null
let host: HTMLElement | null = null

beforeEach(() => {
  // A device nobody has used: no stored selection, no explainer flag.
  // Through `window`, which is the one the code under test writes
  // (client-prefs' defaultStorage) — the bare global is node's own
  // experimental localStorage, a different store that has no clear().
  window.localStorage.clear()
  document.cookie = `${LOCATION_COOKIE}=; max-age=0; path=/`
  mocks.location.pathname = '/events'
  mocks.location.search = {}
  mocks.navigate.mockClear()
  getCurrentPosition.mockReset()
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

function render(ui: ReactElement = <CityFilter signedIn={false} />) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      <QueryClientProvider client={new QueryClient()}>
        {ui}
      </QueryClientProvider>,
    ),
  )
}

function dialog() {
  return document.querySelector<HTMLElement>('[data-slot="dialog-content"]')
}

function openDialog() {
  const el = dialog()
  if (!el) throw new Error('no explainer open')
  return el
}

function button(label: RegExp) {
  const el = [...openDialog().querySelectorAll('button')].find((b) =>
    label.test(b.textContent),
  )
  if (!el) throw new Error(`no button matching ${label}`)
  return el
}

// A plain click, unlike the Select in radius-select.test: Radix opens a
// popover from the trigger's onClick, where a select opens on pointerdown.
function openPopover() {
  const el = document.querySelector<HTMLElement>('[role="combobox"]')
  if (!el) throw new Error('no location trigger')
  act(() => el.click())
}

function nearMeItem() {
  const el = [
    ...document.querySelectorAll<HTMLElement>('[data-slot="command-item"]'),
  ].find((item) => /near me/i.test(item.textContent))
  if (!el) throw new Error('no Near Me item')
  return el
}

describe('the location explainer in the header control', () => {
  it('greets a first-time arrival', () => {
    render()
    expect(openDialog().textContent).toContain('search for events nearby')
  })

  // The point of the whole dialog: the browser's prompt is a sentence we
  // cannot add to, so ours has to come first and on its own.
  it('asks the browser nothing until the viewer agrees', () => {
    render()
    expect(getCurrentPosition).not.toHaveBeenCalled()
    act(() => button(/share my location/i).click())
    expect(getCurrentPosition).toHaveBeenCalledTimes(1)
  })

  it('files the grant as a location, the way a city pick is filed', () => {
    render()
    act(() => button(/share my location/i).click())
    const onGrant = getCurrentPosition.mock.calls[0][0] as (position: {
      coords: typeof LOCATED
    }) => void
    act(() => onGrant({ coords: LOCATED }))
    // Into the cookie every filtered surface reads, and nowhere else: the
    // coordinates of a grant are the sharpest thing this app knows about a
    // viewer, and a URL is a thing people send each other (VEN-1085).
    expect(readLocationSelection()).toEqual({
      kind: 'near-me',
      lat: 59.33,
      lng: 18.06,
    })
    // Already on the feed this filters, so there is nowhere to go — the
    // subscription to the store is what gets the location onto the page.
    expect(mocks.navigate).not.toHaveBeenCalled()
    // Nothing left of the dialog to dismiss.
    expect(dialog()).toBeNull()
  })

  // The hop a pick made on a page without a feed of its own, with the one
  // thing that must not ride along: the location.
  it('takes a pick on another page to the feed, carrying no coordinates', () => {
    mocks.location.pathname = '/saved'
    mocks.location.search = { tag: ['drone'] }
    render()
    openPopover()
    act(() => nearMeItem().click())
    act(() => button(/share my location/i).click())
    const onGrant = getCurrentPosition.mock.calls[0][0] as (position: {
      coords: typeof LOCATED
    }) => void
    act(() => onGrant({ coords: LOCATED }))
    expect(mocks.navigate).toHaveBeenCalledTimes(1)
    const { to, search } = mocks.navigate.mock.calls[0][0]
    expect(to).toBe('/events')
    const next = search({ tag: ['drone'] })
    expect(next).not.toHaveProperty('lat', 59.33)
    expect(next.lat).toBeUndefined()
    expect(next.lng).toBeUndefined()
    expect(next.city).toBeUndefined()
    // The URL's own filters still travel.
    expect(next.tag).toEqual(['drone'])
  })

  it('asks once per device, not once per page view', () => {
    render()
    act(() => button(/not now/i).click())
    expect(dialog()).toBeNull()
    act(() => root?.unmount())
    render()
    expect(dialog()).toBeNull()
  })

  // Where storage is denied — privacy mode, a blocked third-party context —
  // client-prefs degrades every write to a no-op, so the once-per-device flag
  // cannot carry this. Without the in-memory guard beside it the modal
  // reappears on every filter the viewer types, since the effect re-checks
  // whenever the URL's search changes.
  it('does not reappear on the next filter when storage is denied', () => {
    const denied = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
      removeItem: () => {},
      clear: () => {},
    }
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: denied,
    })
    try {
      render()
      act(() => button(/not now/i).click())
      expect(dialog()).toBeNull()
      // The viewer walks to a page a location does not filter and back. This
      // header is not remounted by a navigation, but the arrival effect does
      // re-run — `asksHere` flips with the path — so without the in-memory
      // guard the modal would be back.
      for (const pathname of ['/saved', '/events']) {
        act(() => {
          mocks.location.pathname = pathname
          root!.render(
            <QueryClientProvider client={new QueryClient()}>
              <CityFilter signedIn={false} />
            </QueryClientProvider>,
          )
        })
        expect(dialog()).toBeNull()
      }
    } finally {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: localStore,
      })
    }
  })

  // The issue's reason for putting it behind Near Me as well: a viewer who
  // denied the browser permission has no way back to its prompt, and a
  // dismissed arrival modal must not be the end of the road either.
  it('comes back every time Near Me is picked', () => {
    render()
    act(() => button(/not now/i).click())
    openPopover()
    act(() => nearMeItem().click())
    expect(openDialog().textContent).toContain('search for events nearby')
    // Still nothing asked of the browser on the strength of a menu press.
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  // A legacy link's coordinates are somebody else's, and they are scrubbed
  // off the URL before this renders (VEN-1085) — so they answer nothing, and
  // a viewer who has never chosen is still owed the ask.
  it('still asks a viewer who arrives on a legacy located link', () => {
    mocks.location.search = { lat: 59.33, lng: 18.06 }
    render()
    expect(dialog()).not.toBeNull()
  })

  // An unprompted modal whose primary button navigates the viewer to /events
  // is an interruption on a page they followed a link to read — and
  // dismissing it would spend the one ask there. /welcome and /login are
  // covered by the same rule, since a location answered on either routes
  // away too.
  it.each([
    '/welcome',
    '/login',
    '/events/did:plc:abc/3kabc',
    '/saved',
    '/venues/did:plc:abc',
  ])('does not interrupt %s', (pathname) => {
    mocks.location.pathname = pathname
    render()
    expect(dialog()).toBeNull()
    // And the one ask is still owed once the viewer reaches a feed.
    act(() => root?.unmount())
    mocks.location.pathname = '/events'
    render()
    expect(dialog()).not.toBeNull()
  })

  // The signed-out `/` is the hero, which a location does not filter —
  // index.tsx forwards a filtered one to /events — so the ask waits. Signed
  // in, the same path is the For You feed and it lands in place.
  it.each([
    { signedIn: false, asks: false },
    { signedIn: true, asks: true },
  ])('on `/` asks only when it is a feed ($signedIn)', ({ signedIn, asks }) => {
    mocks.location.pathname = '/'
    render(<CityFilter signedIn={signedIn} />)
    expect(dialog() !== null).toBe(asks)
  })

  it('asks on the map, where a location filters in place', () => {
    mocks.location.pathname = '/map'
    render()
    expect(dialog()).not.toBeNull()
  })
})

// The store is the location (VEN-1081, VEN-1085): no URL carries one, so
// this control reads the same answer on every page — which is what it took
// two changes to arrive at. VEN-1081 was the half of it that stopped /saved,
// /activity and an event page from reading "Anywhere" while a stored city was
// filtering every feed in the app; this is the half that stopped the three
// feed routes putting the coordinates in the address bar to do it.
describe('the location in force, on every page', () => {
  function trigger() {
    const el = document.querySelector<HTMLElement>('[role="combobox"]')
    if (!el) throw new Error('no location trigger')
    return el
  }

  function storeStockholm() {
    saveLocationSelection({
      kind: 'city',
      lat: 59.3293,
      lng: 18.0686,
      city: 'Stockholm',
    })
  }

  it.each(['/saved', '/activity', '/events/did:plc:abc/3kabc'])(
    'names the stored city on %s',
    (pathname) => {
      storeStockholm()
      mocks.location.pathname = pathname
      render()
      expect(trigger().getAttribute('aria-label')).toBe('Location: Stockholm')
      expect(trigger().textContent).toContain('Stockholm')
    },
  )

  // The store wins over a URL that still carries a location, which only a
  // link written before VEN-1085 can: the viewer's own feed is filtered by
  // what they chose, so labelling it with a stranger's city would be a lie
  // about the events underneath it.
  it('ignores a location left in the URL by a legacy link', () => {
    storeStockholm()
    mocks.location.search = { lat: 55.6, lng: 13, city: 'Malmö' }
    render()
    expect(trigger().getAttribute('aria-label')).toBe('Location: Stockholm')
  })

  // An explicit Anywhere is a choice, not an absence — the control is right
  // to read Anywhere, here as on a feed.
  it('still reads Anywhere after an explicit clear', () => {
    saveLocationSelection({ kind: 'anywhere' })
    mocks.location.pathname = '/saved'
    render()
    expect(trigger().getAttribute('aria-label')).toBe('Location: Anywhere')
  })

  // The way off it has to come with it: the row is offered for a location in
  // force, and on these pages the stored one is the location in force.
  it('offers the way out of it from the same page', () => {
    storeStockholm()
    mocks.location.pathname = '/saved'
    render()
    openPopover()
    const clear = [...document.querySelectorAll('button')].find((b) =>
      /clear location/i.test(b.textContent),
    )
    expect(clear).toBeDefined()
    act(() => clear!.click())
    // Stored as Anywhere, or the restore on the next feed would bounce the
    // cleared city straight back.
    expect(readLocationSelection()).toEqual({ kind: 'anywhere' })
    // The clear takes the viewer to the feed it applies to, as a pick does,
    // and the URL it lands on says nothing about where either way.
    expect(mocks.navigate).toHaveBeenCalledTimes(1)
    // Not merely undefined: the geo keys are not part of a feed route's
    // search at all any more, so they are absent from what it navigates to.
    expect(
      Object.keys(mocks.navigate.mock.calls[0][0].search({})),
    ).not.toContain('lat')
  })

  // The control writes the store and nothing else: every navigate it makes
  // is a route hop, and a hop that carried the location would put it back in
  // the address bar — the whole of what VEN-1085 is about.
  it('never navigates with a location, from any page', () => {
    for (const pathname of ['/events', '/map', '/saved', '/']) {
      mocks.location.pathname = pathname
      render()
      openPopover()
      const city = [
        ...document.querySelectorAll<HTMLElement>('[data-slot="command-item"]'),
      ].find((item) => !/near me/i.test(item.textContent))
      if (!city) throw new Error('no city to pick')
      act(() => city.click())
      for (const [options] of mocks.navigate.mock.calls) {
        const next = options.search({})
        for (const name of ['lat', 'lng', 'radius', 'city']) {
          expect(
            next[name],
            `${pathname} navigated with ${name}`,
          ).toBeUndefined()
        }
      }
      act(() => root?.unmount())
      host?.remove()
      root = null
      host = null
      mocks.navigate.mockClear()
    }
  })
})
