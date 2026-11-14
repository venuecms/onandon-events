// @vitest-environment jsdom
//
// The wiring with the card; the drawing itself is covered by the placeholder
// lib's node tests.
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

const claims: Array<(url: string | null) => void> = []

vi.mock('#/lib/placeholder/pool', () => ({
  claimPlaceholder: vi.fn(
    () =>
      new Promise<string | null>((resolve) => {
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

async function render(ui: ReactElement) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(ui))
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
      expect(reveal.className).toContain(`${state}:opacity-45`)
    }
    for (const el of [rest, reveal]) {
      expect(el.className).toContain('duration-75')
      expect(el.className).not.toContain('focus-within:')
    }

    // The legibility budget: the drawing's weight and the standing wash are
    // what keep the card's never-inverting text readable over the ink, so a
    // rise here must come through this test, not slip past it.
    expect(rest.className).toContain('opacity-35')
    const veil = document.querySelector<HTMLElement>(
      '[data-slot="generative-cover-veil"]',
    )!
    expect(veil.className).toContain('from-background/85')
    expect(veil.className).toContain('via-background/35')
    expect(veil.className).not.toContain('group-hover:')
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

  it('stays plain when the pool cannot draw', async () => {
    await render(<EventCard event={BASE} timeZone="UTC" />)
    await act(async () => claims[0](null))
    expect(layers()).toHaveLength(0)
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
