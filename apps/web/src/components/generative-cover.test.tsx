// @vitest-environment jsdom
//
// The generative cover's wiring. The drawing itself is covered by the
// placeholder lib's node tests; what is asserted here is the contract with
// the card: nothing in the server markup, a claim per imageless card in
// display order, the photo card claiming nothing, and the three reveal
// states on the layers that appear.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import type { ComponentProps, ReactElement, ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import type { VenueEvent } from '#/lib/events/types'

const claims: Array<(url: string) => void> = []

vi.mock('#/lib/placeholder/pool', () => ({
  claimPlaceholder: vi.fn(
    () =>
      new Promise<string>((resolve) => {
        claims.push(resolve)
      }),
  ),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params: _params,
    search,
    ...rest
  }: {
    to: string
    params?: unknown
    search?: (prev: object) => { tag?: string[] }
  } & ComponentProps<'a'>): ReactNode => {
    const tag = search?.({}).tag
    return <a href={tag ? `${to}?tag=${tag.join()}` : to} {...rest} />
  },
}))

const { GenerativeCover } = await import('./generative-cover')
const { EventCard } = await import('./event-card')
const { claimPlaceholder } = await import('#/lib/placeholder/pool')

const BASE: VenueEvent = {
  uri: 'at://did:plc:venue/community.lexicon.calendar.event/show',
  did: 'did:plc:abcdefghijklmnopqrstuvwx',
  rkey: 'show',
  name: 'A show with no poster',
  createdAt: '2026-11-01T00:00:00.000Z',
  startsAt: '2026-12-01T20:00:00.000Z',
  endsAt: '2026-12-01T23:00:00.000Z',
  tags: [],
  locations: [{ name: 'The Venue' }],
  uris: [],
  artists: [],
  source: 'atproto',
}

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
})

let root: Root | null = null
let host: HTMLElement | null = null

// Async: the cover reaches the pool through a dynamic import, so the claim
// lands a microtask after the effects run and an async act is what flushes it.
async function render(ui: ReactElement) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(ui))
  // A macrotask, not a bare flush: each cover's claim sits a few microtasks
  // down its import chain, deeper than one pass of act's queue reaches.
  await act(async () => await new Promise((r) => setTimeout(r, 0)))
}

beforeEach(() => {
  claims.length = 0
  vi.mocked(claimPlaceholder).mockClear()
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

async function settle(index: number) {
  await act(async () => claims[index](`data:image/png;base64,mask${index}`))
}

const layers = () =>
  document.querySelectorAll<HTMLElement>('[data-slot^="generative-cover"]')

describe('the generative cover', () => {
  it('adds nothing to the server markup of an imageless card', () => {
    const html = renderToStaticMarkup(<GenerativeCover />)
    expect(html).toBe('')
    expect(claimPlaceholder).not.toHaveBeenCalled()
  })

  it('claims one drawing per imageless card, in display order', async () => {
    await render(
      <>
        <EventCard event={BASE} timeZone="UTC" />
        <EventCard event={{ ...BASE, rkey: 'other' }} timeZone="UTC" />
      </>,
    )
    expect(claimPlaceholder).toHaveBeenCalledTimes(2)
    expect(layers()).toHaveLength(0)

    await settle(0)
    await settle(1)
    expect(
      document.querySelectorAll('[data-slot="generative-cover-rest"]'),
    ).toHaveLength(2)
  })

  it('claims nothing for a card with a photo', async () => {
    await render(
      <EventCard
        event={{ ...BASE, image: { cid: 'bafkreiexamplecoverblobcid' } }}
        timeZone="UTC"
      />,
    )
    expect(claimPlaceholder).not.toHaveBeenCalled()
  })

  it('prints in black and white at rest and lets the ink through on hover', async () => {
    await render(<EventCard event={BASE} timeZone="UTC" />)
    await settle(0)

    const rest = document.querySelector<HTMLElement>(
      '[data-slot="generative-cover-rest"]',
    )!
    const reveal = document.querySelector<HTMLElement>(
      '[data-slot="generative-cover-reveal"]',
    )!

    // The rest layer is the un-themed ink; the reveal layer is the theme's.
    expect(rest.style.backgroundColor).toBe('var(--ink-default)')
    expect(reveal.style.backgroundColor).toBe('var(--foreground)')

    // The same three ways in as the photo reveal, and never focus-within.
    for (const state of [
      'group-hover',
      'group-active',
      'group-has-focus-visible',
    ]) {
      expect(rest.className).toContain(`${state}:opacity-0`)
      expect(reveal.className).toContain(`${state}:opacity-60`)
    }
    for (const el of [rest, reveal]) {
      expect(el.className).toContain('duration-75')
      expect(el.className).not.toContain('focus-within:')
    }
  })

  it('keeps every layer behind the card content', async () => {
    await render(<EventCard event={BASE} timeZone="UTC" />)
    await settle(0)
    expect(layers()).toHaveLength(3)
    for (const el of Array.from(layers())) {
      const z = el.className.match(/(?<=\s|^)-?z-\[?[\w.]+/g) ?? []
      expect(z.length).toBeGreaterThan(0)
      expect(z.filter((c) => !c.startsWith('-z-'))).toEqual([])
    }
    // And the grain still prints over the drawing: it comes after every
    // generative layer at the same negative level.
    const grain = document.querySelector<HTMLElement>('.riso-grain')!
    const last = Array.from(layers()).at(-1)!
    expect(
      grain.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy()
  })

  it('drops a claim that lands after the card is gone', async () => {
    await render(<EventCard event={BASE} timeZone="UTC" />)
    expect(claims).toHaveLength(1)
    act(() => root!.unmount())
    // Resolving now must not warn about a state update on an unmounted
    // component — the effect's cleanup dropped the claim.
    await settle(0)
    expect(layers()).toHaveLength(0)
  })
})
