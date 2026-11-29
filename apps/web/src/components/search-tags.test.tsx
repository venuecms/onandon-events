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
import { SearchTags, useSearchTags } from './search-tags'
import type { Root } from 'react-dom/client'

const mocks = vi.hoisted(() => ({
  fetchFacetOptions: vi.fn(),
}))

// Static, not dynamic: a mocked import chain resolved inside `act` is lost
// before the assertion.
vi.mock('#/lib/events/api', () => ({
  fetchFacetOptions: mocks.fetchFacetOptions,
}))

function options(...values: string[]) {
  return values.map((value) => ({ value, count: 1 }))
}

function viewport(matches: boolean) {
  vi.stubGlobal('matchMedia', () => ({ matches }))
}

let reported: ReturnType<typeof useSearchTags>

function Probe() {
  reported = useSearchTags()
  return null
}

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

let container: HTMLDivElement
let root: Root

async function render(element: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>{element}</QueryClientProvider>,
    )
  })
  await settle()
}

async function settle() {
  for (let hop = 0; hop < 3; hop += 1) {
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0))
    })
  }
}

function chips(): HTMLButtonElement[] {
  return [...container.querySelectorAll<HTMLButtonElement>('button')].filter(
    (button) => button.getAttribute('aria-pressed') !== null,
  )
}

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
})

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  mocks.fetchFacetOptions.mockReset()
})

describe('useSearchTags', () => {
  it('asks for nothing on a viewport with no column to paint it in', async () => {
    viewport(false)
    await render(<Probe />)
    expect(mocks.fetchFacetOptions).not.toHaveBeenCalled()
    expect(reported).toEqual({ tags: [], pending: false })
  })

  it('holds the track while the read is in flight', async () => {
    viewport(true)
    mocks.fetchFacetOptions.mockReturnValue(new Promise(() => {}))
    await render(<Probe />)
    expect(reported).toEqual({ tags: [], pending: true })
  })

  it('asks for a page the endpoint will not clamp', async () => {
    viewport(true)
    mocks.fetchFacetOptions.mockResolvedValue(options('jazz'))
    await render(<Probe />)
    expect(mocks.fetchFacetOptions).toHaveBeenCalledWith(
      { facet: 'tag', q: '', limit: 50 },
      expect.anything(),
    )
  })

  it('drops the column when the index has no tags to show', async () => {
    viewport(true)
    mocks.fetchFacetOptions.mockResolvedValue([])
    await render(<Probe />)
    expect(reported).toEqual({ tags: [], pending: false })
  })
})

describe('the All Events tag column', () => {
  it('stands a placeholder in the track until the tags land', async () => {
    viewport(true)
    await render(<SearchTags tags={[]} pending onApply={() => {}} />)
    expect(container.querySelector('aside')).toBeTruthy()
    expect(chips()).toHaveLength(0)
  })

  it('adds a pressed tag to the filter instead of replacing it', async () => {
    viewport(true)
    const onApply = vi.fn()
    await render(
      <SearchTags
        tags={['jazz', 'techno']}
        pending={false}
        tag={['jazz']}
        onApply={onApply}
      />,
    )
    const [jazz, techno] = chips()
    expect(jazz.getAttribute('aria-pressed')).toBe('true')
    expect(techno.getAttribute('aria-pressed')).toBe('false')
    await act(async () => techno.click())
    expect(onApply).toHaveBeenCalledWith({ tag: ['jazz', 'techno'] })
    await act(async () => jazz.click())
    expect(onApply).toHaveBeenLastCalledWith({ tag: undefined })
  })

  it('keeps a selected tag visible past the first page', async () => {
    viewport(true)
    const many = Array.from({ length: 26 }, (_, i) => `tag-${i}`)
    await render(
      <SearchTags
        tags={many}
        pending={false}
        tag={['tag-25']}
        onApply={() => {}}
      />,
    )
    const shown = chips().map((chip) => chip.textContent)
    expect(shown).toHaveLength(26)
    expect(shown.at(-1)).toBe('tag-25')
  })
})
