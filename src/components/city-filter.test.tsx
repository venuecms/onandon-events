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
// readStoredLocation is a createIsomorphicFn, whose branch is chosen at build
// time by the Start vite plugin. Vitest does not run that plugin, and the
// stub it falls back to resolves to the *server* branch — which would look
// for a request cookie that does not exist in a jsdom run, and read every
// stored selection below as "never chose". The client branch is what a
// browser runs and what these assertions are about, so it is wired up here
// by hand. (Its one line is `readLocationSelection`, straight off
// document.cookie — the same reader the writes below go through.)
vi.mock('#/lib/events/stored-location', async () => {
  const actual = await vi.importActual<typeof LocationSelectionModule>(
    '#/lib/events/location-selection',
  )
  return { readStoredLocation: () => actual.readLocationSelection() }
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
    // Into the URL, through the control's own navigate…
    expect(mocks.navigate).toHaveBeenCalledTimes(1)
    const { search } = mocks.navigate.mock.calls[0][0]
    expect(search({})).toMatchObject({ lat: 59.33, lng: 18.06 })
    // …and into the cookie the routes restore from, so the next visit does
    // not ask again.
    expect(document.cookie).toContain(LOCATION_COOKIE)
    // Nothing left of the dialog to dismiss.
    expect(dialog()).toBeNull()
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
      // The viewer types a tag filter: a new search object, so the arrival
      // effect runs again.
      act(() => {
        mocks.location.search = { tag: ['drone'] }
        root!.render(
          <QueryClientProvider client={new QueryClient()}>
            <CityFilter signedIn={false} />
          </QueryClientProvider>,
        )
      })
      expect(dialog()).toBeNull()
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

  it('leaves a viewer who arrives on a located link alone', () => {
    mocks.location.search = { lat: 59.33, lng: 18.06 }
    render()
    expect(dialog()).toBeNull()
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

// VEN-1081: the stored location is restored by the beforeLoad of the three
// routes it filters, so everywhere else the URL says nothing about where —
// and this control, which reads the URL, said "Anywhere" on /saved, on
// /activity and on an event page while the stored city was still filtering
// every feed in the app. Switching tabs read as though the location had been
// dropped, and switching back as though something had set it again.
describe('the location in force on a page whose URL does not carry one', () => {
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

  // The URL is the filter wherever it speaks: a shared link's city must not
  // be relabelled as whatever this viewer happens to have stored.
  it('lets the URL win when it says where', () => {
    storeStockholm()
    mocks.location.search = { lat: 55.6, lng: 13, city: 'Malmö' }
    render()
    expect(trigger().getAttribute('aria-label')).toBe('Location: Malmö')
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
    expect(mocks.navigate).toHaveBeenCalledTimes(1)
    expect(mocks.navigate.mock.calls[0][0].search({})).toMatchObject({
      lat: undefined,
      lng: undefined,
      city: undefined,
    })
  })
})
