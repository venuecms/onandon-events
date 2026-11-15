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

vi.mock('#/lib/placeholder/pool', () => {
  const slot = () =>
    new Promise<string | null>((resolve) => {
      claims.push(resolve)
    })
  return { claimPlaceholderPair: vi.fn(() => [slot(), slot()]) }
})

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
const { claimPlaceholderPair } = await import('#/lib/placeholder/pool')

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
  vi.mocked(claimPlaceholderPair).mockClear()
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

const plate = (name: string) =>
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
    expect(claimPlaceholderPair).not.toHaveBeenCalled()
  })

  it('claims one pair per imageless card, in display order', async () => {
    await render(
      <>
        <EventCard event={BASE} timeZone="UTC" />
        <EventCard event={{ ...BASE, rkey: 'other' }} timeZone="UTC" />
      </>,
    )
    expect(claimPlaceholderPair).toHaveBeenCalledTimes(2)
    expect(layers()).toHaveLength(0)

    for (let i = 0; i < 4; i++) await settle(i)
    expect(
      document.querySelectorAll('[data-slot="generative-cover-plate-a"]'),
    ).toHaveLength(2)
    expect(
      document.querySelectorAll('[data-slot="generative-cover-plate-b"]'),
    ).toHaveLength(2)
    const masks = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-slot^="generative-cover-plate"]',
      ),
      (el) => el.style.maskImage,
    )
    expect(masks).toEqual(
      [0, 1, 2, 3].map((i) => `url("data:image/png;base64,mask${i}")`),
    )
  })

  it('prints the first plate without waiting for the second', async () => {
    await render(<EventCard event={BASE} timeZone="UTC" />)
    await settle(0)
    expect(plate('plate-a')).not.toBeNull()
    expect(plate('plate-b')).toBeNull()
    await settle(1)
    expect(plate('plate-b')).not.toBeNull()
  })

  it('claims nothing for a card with a photo', async () => {
    await render(
      <EventCard
        event={{ ...BASE, image: { cid: 'bafkreiexamplecoverblobcid' } }}
        timeZone="UTC"
      />,
    )
    expect(claimPlaceholderPair).not.toHaveBeenCalled()
  })

  it('prints in black and white at rest and lets the ink through on hover', async () => {
    await render(<EventCard event={BASE} timeZone="UTC" />)
    await settle(0)
    await settle(1)

    for (const [name, restOpacity, revealOpacity] of [
      ['plate-a', 'opacity-35', 'opacity-45'],
      ['plate-b', 'opacity-20', 'opacity-30'],
    ] as const) {
      const rest = plate(name)!.querySelector<HTMLElement>(
        '[data-slot="generative-cover-rest"]',
      )!
      const reveal = plate(name)!.querySelector<HTMLElement>(
        '[data-slot="generative-cover-reveal"]',
      )!

      // The rest layer is the un-themed ink; the reveal layer is the theme's.
      expect(rest.style.backgroundColor).toBe('var(--ink-default)')
      expect(reveal.style.backgroundColor).toBe('var(--foreground)')

      // The same three ways in as the photo reveal, and never focus-within.
      for (const state of REVEAL_STATES) {
        expect(rest.className).toContain(`${state}:opacity-0`)
        expect(reveal.className).toContain(`${state}:${revealOpacity}`)
      }
      for (const el of [rest, reveal]) {
        expect(el.className).toContain('duration-75')
        expect(el.className).not.toContain('focus-within:')
      }

      // The legibility budget: the drawings' weight and the standing wash are
      // what keep the card's never-inverting text readable over the ink, so a
      // rise here must come through this test, not slip past it.
      expect(rest.className).toContain(restOpacity)
    }
    const veil = document.querySelector<HTMLElement>(
      '[data-slot="generative-cover-veil"]',
    )!
    expect(veil.className).toContain('from-background/85')
    expect(veil.className).toContain('via-background/35')
    expect(veil.className).not.toContain('group-hover:')
  })

  it('misregisters the plates at rest and drifts them on a loop on hover', async () => {
    await render(<EventCard event={BASE} timeZone="UTC" />)
    await settle(0)
    await settle(1)

    const a = classList(plate('plate-a')!)
    const b = classList(plate('plate-b')!)

    // Opposite rest offsets, so the pair registers mid-card.
    expect(a).toContain('-translate-x-1')
    expect(a).toContain('translate-y-0.5')
    expect(b).toContain('translate-x-1')
    expect(b).toContain('-translate-y-0.5')

    for (const [classes, animation] of [
      [a, 'animate-cover-drift'],
      [b, 'animate-cover-drift-reverse'],
    ] as const) {
      // motion-safe on the animation itself, so reduced motion gets no
      // animation at all and the plate keeps the rest offsets above.
      expect(classes).toContain(`motion-safe:${animation}`)
      // Paused, not absent: the drift is what loops while a state holds, and
      // dropping it on the way out would jump the plate rather than stop it.
      expect(classes).toContain('motion-safe:paused')
      for (const state of REVEAL_STATES) {
        // motion-safe: under reduced motion the plates hold their rest
        // offsets rather than snapping — transition-none would still jump.
        expect(classes).toContain(`motion-safe:${state}:translate-x-0`)
        expect(classes).toContain(`motion-safe:${state}:translate-y-0`)
        expect(classes).toContain(`motion-safe:${state}:running`)
      }
      // The slide into register is still the transition, because it is the
      // half that has to come back when the pointer leaves.
      expect(classes).toContain('transition-transform')
      expect(classes).toContain('duration-[1600ms]')
    }
  })

  it('keeps every layer behind the card content', async () => {
    await render(<EventCard event={BASE} timeZone="UTC" />)
    await settle(0)
    await settle(1)
    expect(layers()).toHaveLength(7)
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
    await act(async () => {
      claims[0](null)
      claims[1](null)
    })
    expect(layers()).toHaveLength(0)
  })

  it('prints one plate when the pool dies after the first drawing', async () => {
    await render(<EventCard event={BASE} timeZone="UTC" />)
    await act(async () => {
      claims[0]('data:image/png;base64,mask0')
      claims[1](null)
    })
    expect(plate('plate-a')).not.toBeNull()
    expect(plate('plate-b')).toBeNull()
    expect(plate('veil')).not.toBeNull()
  })

  it('keeps a live second drawing when the first claim is dead', async () => {
    // Reachable when a card's pair straddles the pool's wrap: dead slots are
    // a suffix of one lap, so the next lap's slot can still be live.
    await render(<EventCard event={BASE} timeZone="UTC" />)
    await act(async () => {
      claims[0](null)
      claims[1]('data:image/png;base64,mask1')
    })
    expect(plate('plate-a')).not.toBeNull()
    expect(plate('plate-b')).toBeNull()
  })

  it('drops a claim that lands after the card is gone', async () => {
    await render(<EventCard event={BASE} timeZone="UTC" />)
    expect(claims).toHaveLength(2)
    act(() => root!.unmount())
    // Resolving now must not warn about a state update on an unmounted
    // component — the effect's cleanup dropped the claim.
    await settle(0)
    await settle(1)
    expect(layers()).toHaveLength(0)
  })
})
