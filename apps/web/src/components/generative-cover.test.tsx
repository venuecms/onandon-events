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

const part = (name: string) =>
  document.querySelector<HTMLElement>(`[data-slot="generative-cover-${name}"]`)

const classList = (el: HTMLElement) => el.className.split(/\s+/)

const REVEAL_STATES = [
  'group-hover',
  'group-active',
  'group-has-focus-visible',
] as const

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

    for (let i = 0; i < 2; i++) await settle(i)
    const masks = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-slot="generative-cover-plate"]',
      ),
      (el) => el.style.maskImage,
    )
    expect(masks).toEqual(
      [0, 1].map((i) => `url("data:image/png;base64,mask${i}")`),
    )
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

  it('prints in the theme ink at rest and deepens it on hover', async () => {
    await render(<EventCard event={BASE} timeZone="UTC" />)
    await settle(0)

    const ink = part('ink')!
    expect(ink.style.backgroundColor).toBe('var(--foreground)')

    // The same three ways in as the photo reveal, and never focus-within.
    for (const state of REVEAL_STATES) {
      expect(ink.className).toContain(`${state}:opacity-45`)
      expect(ink.className).not.toContain(`${state}:opacity-0`)
    }
    expect(ink.className).toContain('duration-75')
    expect(ink.className).not.toContain('focus-within:')

    // The legibility budget: the drawing's weight and the standing wash are
    // what keep the card's never-inverting text readable over the ink, so a
    // rise here must come through this test, not slip past it. An exact
    // token, not a substring a variant-prefixed copy could satisfy.
    expect(classList(ink)).toContain('opacity-35')

    const veil = part('veil')!
    expect(veil.className).toContain('from-background/85')
    expect(veil.className).toContain('via-background/35')
    expect(veil.className).not.toContain('group-hover:')
  })

  it('holds the drawing still: one plate, no offset and no motion', async () => {
    await render(<EventCard event={BASE} timeZone="UTC" />)
    await settle(0)

    expect(
      document.querySelectorAll('[data-slot="generative-cover-plate"]'),
    ).toHaveLength(1)
    const plate = part('plate')!.className
    for (const motion of ['translate', 'animate-', 'transition']) {
      expect(plate).not.toContain(motion)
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
