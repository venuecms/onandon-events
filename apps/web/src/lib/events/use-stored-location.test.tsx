// @vitest-environment jsdom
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

// Vitest doesn't run the Start plugin, so createIsomorphicFn falls back to the
// server branch; the client branch is wired by hand.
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
let renders: (EventFilters | null)[]

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
})

beforeEach(() => {
  // jsdom keeps document.cookie across tests in a file.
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

  it('re-renders with the new location when something picks one', () => {
    render(<Filters search={{}} />)
    expect(container.textContent).toBe('Anywhere')

    act(() => saveLocationSelection(STOCKHOLM))
    expect(container.textContent).toBe('Stockholm')
    expect(renders.at(-1)?.lat).toBe(59.3293)

    act(() => saveLocationSelection({ kind: 'anywhere' }))
    expect(container.textContent).toBe('Anywhere')
    expect(renders.at(-1)).toEqual({})
  })

  it('renders once per real change, not once per announcement', () => {
    saveLocationSelection(STOCKHOLM)
    render(<Filters search={{}} />)
    const before = renders.length

    act(() => saveLocationSelection(STOCKHOLM))
    expect(renders.length).toBe(before)

    act(() => saveLocationSelection({ ...STOCKHOLM, radiusKm: 250 }))
    expect(renders.length).toBe(before + 1)
    expect(renders.at(-1)?.radius).toBe(250)
  })

  it('keeps the filters it returns stable across renders', () => {
    saveLocationSelection(STOCKHOLM)
    const search = { q: 'drone' }
    render(<Filters search={search} />)
    render(<Filters search={search} />)
    expect(renders.length).toBeGreaterThan(1)
    expect(renders.at(-1)).toBe(renders.at(0))
  })
})

describe('a location another tab picked', () => {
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

describe('where the cookie does not stick', () => {
  // An own property over jsdom's prototype accessor, so deleting it restores the real one.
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

  it('answers with the held write over a readable stale cookie', () => {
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
