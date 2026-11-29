// @vitest-environment jsdom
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

const LOCATED = { latitude: 59.33, longitude: 18.06 }

const mocks = vi.hoisted(() => ({
  // Typed by its calls: an untyped vi.fn() records `mock.calls` as empty tuples.
  navigate: vi.fn<
    (options: {
      to?: string
      search: (prev: Record<string, unknown>) => Record<string, unknown>
    }) => Promise<void>
  >(() => Promise.resolve()),
  location: { pathname: '/events', search: {} },
}))

// Router primitives throw outside their providers; `useRouterState` takes a selector, so the state is real-shaped.
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ navigate: mocks.navigate }),
  useRouterState: <T,>({
    select,
  }: {
    select: (state: { location: typeof mocks.location }) => T
  }): T => select({ location: mocks.location }),
}))
vi.mock('#/lib/events/api', () => ({
  fetchFacetOptions: () => Promise.resolve([]),
}))
vi.mock('#/components/radius-select', () => ({ RadiusSelect: () => null }))
// A createIsomorphicFn resolves to its server branch without the Start vite plugin; the client branch is wired by hand.
vi.mock('#/lib/events/stored-location', async () => {
  const actual = await vi.importActual<typeof LocationSelectionModule>(
    '#/lib/events/location-selection',
  )
  return { readStoredLocationCookie: () => actual.readLocationCookie() }
})
vi.mock('#/lib/analytics/use-tracked-filters', () => ({
  useTrackedFilters: (
    _search: unknown,
    onApply: (patch: unknown) => void,
    onClear: () => void,
  ) => ({ apply: onApply, clear: onClear }),
}))

const { CityFilter } = await import('./city-filter')

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

// This jsdom's `window.localStorage` has no getItem/setItem, and client-prefs would silently degrade the
// once-per-device flag to a no-op, letting the arrival assertions pass for the wrong reason.
const store = new Map<string, string>()
const localStore = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
  clear: () => store.clear(),
}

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
  // Through `window`: the bare global is node's own localStorage, a different store.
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
    expect(readLocationSelection()).toEqual({
      kind: 'near-me',
      lat: 59.33,
      lng: 18.06,
    })
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()
  })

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

  it('comes back every time Near Me is picked', () => {
    render()
    act(() => button(/not now/i).click())
    openPopover()
    act(() => nearMeItem().click())
    expect(openDialog().textContent).toContain('search for events nearby')
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  it('still asks a viewer who arrives on a legacy located link', () => {
    mocks.location.search = { lat: 59.33, lng: 18.06 }
    render()
    expect(dialog()).not.toBeNull()
  })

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
    act(() => root?.unmount())
    mocks.location.pathname = '/events'
    render()
    expect(dialog()).not.toBeNull()
  })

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

  it('ignores a location left in the URL by a legacy link', () => {
    storeStockholm()
    mocks.location.search = { lat: 55.6, lng: 13, city: 'Malmö' }
    render()
    expect(trigger().getAttribute('aria-label')).toBe('Location: Stockholm')
  })

  it('still reads Anywhere after an explicit clear', () => {
    saveLocationSelection({ kind: 'anywhere' })
    mocks.location.pathname = '/saved'
    render()
    expect(trigger().getAttribute('aria-label')).toBe('Location: Anywhere')
  })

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
    expect(readLocationSelection()).toEqual({ kind: 'anywhere' })
    expect(mocks.navigate).toHaveBeenCalledTimes(1)
    expect(
      Object.keys(mocks.navigate.mock.calls[0][0].search({})),
    ).not.toContain('lat')
  })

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
