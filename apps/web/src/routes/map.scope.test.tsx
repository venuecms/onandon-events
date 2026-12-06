// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '#/lib/i18n/messages'
import { defaultTranslator as t } from '#/lib/i18n/translate'
import type { ComponentType, ReactElement, ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import type { MapEventsPayload } from '#/lib/map/points'
import type { MapSearch } from '#/lib/map/scope'

const VIEWER = 'did:plc:alice'

type ApplyFilters = (patch: Partial<MapSearch>) => void
type NavigateTo = { search: (prev: MapSearch) => MapSearch }

const mocks = vi.hoisted(
  (): {
    search: Record<string, unknown>
    viewerDid: string | null
    scope: MapEventsPayload['scope']
    // Every read this page makes, so the viewer slot of the key can be asserted.
    keys: Array<ReadonlyArray<unknown>>
    navigate: ReturnType<typeof vi.fn>
    apply: ApplyFilters | null
    carryParams: Readonly<Record<string, string>> | undefined
  } => ({
    search: {},
    viewerDid: null,
    scope: 'followed',
    keys: [],
    navigate: vi.fn(),
    apply: null,
    carryParams: undefined,
  }),
)

function payload(): MapEventsPayload {
  return {
    scope: mocks.scope,
    pins: [],
    total: 900,
    matched: 12,
    plottable: 12,
    plotted: 12,
    modes: [],
  }
}

type QueryOptions = { queryKey: ReadonlyArray<unknown> }

function record<T extends QueryOptions>(
  options: T,
): { data: MapEventsPayload } {
  mocks.keys.push(options.queryKey)
  return { data: payload() }
}

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({
    ...opts,
    fullPath: '/map',
    useSearch: () => mocks.search,
  }),
  rootRouteId: '__root__',
  redirect: (options: unknown) => options,
  useLoaderData: () => ({ did: mocks.viewerDid }),
  useNavigate: () => mocks.navigate,
  useRouter: () => ({ invalidate: vi.fn() }),
  // The fallback alone: maplibre has no place in a jsdom render.
  ClientOnly: ({ fallback }: { fallback: ReactNode }) => fallback,
  Link: ({
    to,
    search,
    children,
  }: {
    to: string
    search: MapSearch
    children: ReactNode
  }) => (
    <a href={to} data-search={JSON.stringify(search)}>
      {children}
    </a>
  ),
}))
vi.mock('@tanstack/react-query', () => ({
  queryOptions: (options: unknown) => options,
  keepPreviousData: undefined,
  useQuery: (options: QueryOptions) => ({
    ...record(options),
    isPlaceholderData: false,
  }),
  useSuspenseQuery: (options: QueryOptions) => record(options),
}))
// Stubbed down to the two props this page's scope depends on: the bar is the
// only control that narrows it, and its native submit rebuilds the whole query.
vi.mock('#/components/event-filters', () => ({
  EventFilters: ({
    onApply,
    carryParams,
  }: {
    onApply: ApplyFilters
    carryParams?: Readonly<Record<string, string>>
  }) => {
    mocks.apply = onApply
    mocks.carryParams = carryParams
    return null
  },
}))
vi.mock('#/lib/analytics/client', () => ({ track: vi.fn() }))

const { Route } = await import('./map')
const MapPage = (Route as unknown as { component: ComponentType }).component

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

let container: HTMLDivElement
let root: Root

function render(element: ReactElement): void {
  act(() => {
    root.render(element)
  })
}

function scopeLink(): HTMLAnchorElement | null {
  return container.querySelector('a[data-search]')
}

beforeEach(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
  mocks.search = {}
  mocks.viewerDid = VIEWER
  mocks.scope = 'all'
  mocks.keys = []
  mocks.apply = null
  mocks.carryParams = undefined
  mocks.navigate.mockClear()
  container = document.createElement('div')
  document.body.append(container)
  act(() => {
    root = createRoot(container)
  })
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  container.remove()
})

describe('the map’s scope link (VEN-1203)', () => {
  it('reads the whole index for a signed-in viewer by default', () => {
    render(<MapPage />)
    expect(mocks.keys.length).toBeGreaterThan(0)
    for (const key of mocks.keys) expect(key[1]).toBeNull()
    expect(container.textContent).toContain(
      t('common.aggregated', { count: 900 }),
    )
  })

  it('offers the follows beside the index-wide note', () => {
    render(<MapPage />)
    const link = scopeLink()
    expect(link?.textContent).toBe(en['map.scope.showFollowed'])
    expect(JSON.parse(link?.dataset.search ?? 'null')).toMatchObject({
      following: true,
    })
  })

  it('reads the followed map once the flag is on', () => {
    mocks.search = { following: true }
    mocks.scope = 'followed'
    render(<MapPage />)
    expect(mocks.keys.length).toBeGreaterThan(0)
    for (const key of mocks.keys) expect(key[1]).toBe(VIEWER)
  })

  // Or the flag reaches /v1/map/events as a query param nobody reads.
  it('keeps the flag out of the filters it reads with', () => {
    mocks.search = { following: true, q: 'drone' }
    mocks.scope = 'followed'
    render(<MapPage />)
    expect(mocks.keys.length).toBeGreaterThan(0)
    for (const key of mocks.keys) {
      expect(key[2]).toMatchObject({ q: 'drone' })
      expect(Object.keys(key[2] as object)).not.toContain('following')
    }
  })

  it('keeps the way back, with the flag off', () => {
    mocks.search = { following: true, q: 'drone' }
    mocks.scope = 'followed'
    render(<MapPage />)
    const link = scopeLink()
    expect(container.textContent).toContain(en['map.scope.followed'])
    expect(link?.textContent).toBe(en['map.scope.showAll'])
    const search = JSON.parse(link?.dataset.search ?? 'null') as MapSearch
    expect(search.following).toBeUndefined()
    expect(search.q).toBe('drone')
  })

  // The followed read falls through to the public map where the follows have
  // nothing plottable, and this link is the only thing that clears the flag.
  it('keeps the way back where the follows plotted nothing', () => {
    mocks.search = { following: true }
    mocks.scope = 'all'
    render(<MapPage />)
    expect(scopeLink()?.textContent).toBe(en['map.scope.showAll'])
  })

  it('offers nothing to a signed-out viewer, who has no follows to show', () => {
    mocks.viewerDid = null
    render(<MapPage />)
    expect(scopeLink()).toBeNull()
  })

  it('narrowing the followed map keeps it followed', () => {
    mocks.search = { following: true }
    mocks.scope = 'followed'
    render(<MapPage />)
    act(() => {
      mocks.apply?.({ q: 'drone' })
    })
    const [to] = mocks.navigate.mock.calls[0] as [NavigateTo]
    expect(to.search({ following: true })).toEqual({
      q: 'drone',
      following: true,
    })
  })

  it('hands the bar the flag, so a search made before hydration keeps it', () => {
    mocks.search = { following: true }
    mocks.scope = 'followed'
    render(<MapPage />)
    expect(mocks.carryParams).toEqual({ following: 'true' })
  })

  it('hands the bar nothing on the default map', () => {
    render(<MapPage />)
    expect(mocks.carryParams).toBeUndefined()
  })
})
