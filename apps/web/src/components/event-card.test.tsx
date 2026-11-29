import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { EVENT_CARD_BOX } from '#/lib/layout'
import type { ComponentProps, ReactNode } from 'react'
import type { VenueEvent } from '#/lib/events/types'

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

vi.mock('#/lib/events/use-delete-event', () => ({
  useEventDelete: () => ({
    pending: false,
    error: null,
    remove: vi.fn(),
    forget: vi.fn(),
  }),
}))

const { EventCard } = await import('./event-card')

const BASE: VenueEvent = {
  uri: 'at://did:plc:venue/community.lexicon.calendar.event/show',
  did: 'did:plc:abcdefghijklmnopqrstuvwx',
  rkey: 'show',
  name: 'A show with a title long enough to wrap onto a second line',
  createdAt: '2026-11-01T00:00:00.000Z',
  startsAt: '2026-12-01T20:00:00.000Z',
  endsAt: '2026-12-01T23:00:00.000Z',
  tags: ['punk', 'all-ages'],
  locations: [{ name: 'The Venue' }],
  uris: [],
  artists: [{ name: 'Someone', order: 0 }],
  source: 'atproto',
}

function rootClasses(html: string): string[] {
  const root = /<[a-z]+ [^>]*data-slot="event-card"[^>]*>/i.exec(html)
  if (!root) throw new Error(`no event-card root in: ${html.slice(0, 120)}`)
  const match = /class="([^"]*)"/.exec(root[0])
  if (!match) throw new Error(`no class attribute on: ${root[0]}`)
  return match[1].split(/\s+/).filter(Boolean).sort()
}

function render(event: VenueEvent): string {
  return renderToStaticMarkup(<EventCard event={event} timeZone="UTC" />)
}

describe('an event card is the same box with or without a photo', () => {
  const withPhoto = render({
    ...BASE,
    image: { cid: 'bafkreiexamplecoverblobcid', alt: '' },
  })
  const without = render(BASE)

  it('renders the two cases the issue is about', () => {
    expect(withPhoto).toContain('<img')
    expect(without).not.toContain('<img')
  })

  it('sizes the box the same way in both', () => {
    expect(rootClasses(without)).toEqual(rootClasses(withPhoto))
  })

  it('takes its height from the portrait ratio, not from its content', () => {
    for (const [name, html] of [
      ['with a photo', withPhoto],
      ['without one', without],
    ] as const) {
      const classes = rootClasses(html)
      expect(classes, name).toContain(EVENT_CARD_BOX)
      expect(
        classes.filter((c) => /^(?:min-)?h-/.test(c)),
        name,
      ).toEqual([])
    }
  })

  it('still renders the content either way', () => {
    for (const html of [withPhoto, without]) {
      expect(html).toContain('A show with a title')
      expect(html).toContain('The Venue')
      expect(html).toContain('Someone')
      expect(html).toContain('punk')
    }
  })
})

describe('the card venue row', () => {
  it('is the venue name alone when the surface says nothing', () => {
    const html = render(BASE)
    expect(html).toContain('The Venue')
    expect(html).not.toContain('verified venue')
    expect(html).not.toContain('<button')
  })

  it('draws a tick naming the venue when the publisher claimed its page', () => {
    const html = renderToStaticMarkup(
      <EventCard event={BASE} timeZone="UTC" claimedName="Fylkingen" />,
    )
    expect(html).toContain('Fylkingen is a verified venue')
    expect(html).not.toContain('The Venue')
  })

  it('refuses to tick a room, however claimed the publisher is', () => {
    const html = renderToStaticMarkup(
      <EventCard event={BASE} timeZone="UTC" claimedName={null} />,
    )
    expect(html).toContain('The Venue')
    expect(html).not.toContain('verified venue')
  })

  it('carries no follow control, however loaded the card is', () => {
    const html = renderToStaticMarkup(
      <EventCard
        event={{ ...BASE, image: { cid: 'bafkreiexamplecoverblobcid' } }}
        timeZone="UTC"
        claimedName="Fylkingen"
      />,
    )
    expect(html).not.toContain('<button')
    expect(html).not.toContain('aria-pressed')
    expect(html).not.toContain('Follow')
  })

  it('keeps interactive content out of the card link rather than inside it', () => {
    const html = renderToStaticMarkup(<EventCard event={BASE} timeZone="UTC" />)
    expect(html, 'the fixture has to carry a chip to nest').toMatch(
      /href="\/events\?tag=punk"/,
    )
    // `<a\b`, not `<a`, which would also match the `<article>` root.
    expect(html, 'an anchor nested inside an anchor').not.toMatch(
      /<a\b[^>]*>(?:(?!<\/a>)[\s\S])*?<a\b/,
    )
    expect(html).toMatch(/<a[^>]*class="[^"]*after:inset-0/)
  })

  it('links each tag chip to the feed the card is in', () => {
    const card = (tagFeed?: '/' | '/events') =>
      renderToStaticMarkup(
        <EventCard event={BASE} timeZone="UTC" tagFeed={tagFeed} />,
      )
    expect(card()).toContain('href="/events?tag=punk"')
    expect(card('/events')).toContain('href="/events?tag=punk"')
    expect(card('/')).toContain('href="/?tag=punk"')
  })

  it('lifts tag chips above the stretched link without a z-index', () => {
    const html = renderToStaticMarkup(<EventCard event={BASE} timeZone="UTC" />)
    const chip = html.match(/<a[^>]*href="\/events\?tag=punk"[^>]*>/)?.[0]
    expect(chip).toMatch(/class="[^"]*\brelative\b/)
    expect(chip).not.toMatch(/\bz-/)
  })

  it('leaves nothing stacked above the link that spans the card', () => {
    const html = renderToStaticMarkup(
      <EventCard
        event={{ ...BASE, image: { cid: 'bafkreiexamplecoverblobcid' } }}
        timeZone="UTC"
        claimedName="Fylkingen"
      />,
    )
    const zIndexes = html.match(/(?<=\s|")-?z-\[?[\w.]+/g) ?? []
    expect(zIndexes.length, 'the cover layers must sit behind').toBeGreaterThan(
      0,
    )
    expect(zIndexes.filter((z) => !z.startsWith('-z-'))).toEqual([])
    expect(rootClasses(html)).toContain('isolate')
  })
})

function classLists(html: string, tag: string): string[][] {
  const out: string[][] = []
  for (const [open] of html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'gi'))) {
    const match = /class="([^"]*)"/.exec(open)
    out.push(match ? match[1].split(/\s+/).filter(Boolean) : [])
  }
  return out
}

describe('the cover reveals in colour on hover', () => {
  const html = renderToStaticMarkup(
    <EventCard
      event={{ ...BASE, image: { cid: 'bafkreiexamplecoverblobcid' } }}
      timeZone="UTC"
      claimedName="Fylkingen"
    />,
  )
  const cover = classLists(html, 'img')[0] ?? []

  it('prints a grey at rest and the photograph on hover', () => {
    for (const resting of ['grayscale', 'contrast-125', 'opacity-55']) {
      expect(cover, 'the at-rest print').toContain(resting)
    }
    expect(cover.filter((c) => c.includes('focus-within:'))).toEqual([])
    for (const state of [
      'group-hover',
      'group-active',
      'group-has-focus-visible',
    ]) {
      expect(cover, state).toContain(`${state}:grayscale-0`)
      expect(cover, state).toContain(`${state}:contrast-100`)
      expect(cover, state).toContain(`${state}:opacity-100`)
    }
  })

  it('takes every printed layer off the photo with it', () => {
    const layers = classLists(html, 'div').filter((c) => c.includes('-z-10'))
    expect(layers.length, 'the grain and the wash').toBe(2)
    for (const layer of layers) {
      expect(layer).toContain('group-hover:opacity-0')
      expect(layer).toContain('group-active:opacity-0')
      expect(layer).toContain('group-has-focus-visible:opacity-0')
    }
  })

  it('pulls the at-rest cover in ink rather than in neutral grey', () => {
    const wash = classLists(html, 'div').find((c) => c.includes('-z-20'))
    expect(wash, 'the duotone wash').toBeDefined()
    expect(wash).toContain('bg-foreground/12')

    expect(wash).not.toContain('group-hover:opacity-0')

    expect(
      classLists(render(BASE), 'div').filter((c) => c.includes('-z-20')),
    ).toEqual([])
  })

  it('reveals quickly enough to feel like a response to the pointer', () => {
    const layers = classLists(html, 'div').filter((c) => c.includes('-z-10'))
    for (const layer of [cover, ...layers]) {
      expect(layer).toContain('duration-75')
    }
  })

  it('inverts the header ink instead of putting a panel behind it', () => {
    expect(html).not.toContain('group-hover:bg-background')

    const inverted = (classes: string[]) => {
      expect(classes).toContain('group-hover:text-print-paper')
      expect(classes).toContain('group-active:text-print-paper')
      expect(classes).toContain('group-has-focus-visible:text-print-paper')
      expect(classes).toContain('duration-75')
    }
    const block = classLists(html, 'div').find((c) => c.includes('p-4'))
    inverted(block ?? [])
    const lines = classLists(html, 'p')
    expect(lines).toHaveLength(2)
    for (const line of lines) inverted(line)
  })

  it('leaves the coverless card alone', () => {
    const without = render(BASE)
    const layers = classLists(without, 'div').filter((c) =>
      c.includes('riso-grain'),
    )
    expect(layers.length).toBe(1)
    expect(layers[0]).not.toContain('group-hover:opacity-0')
    expect(without).not.toContain('group-hover:text-print-paper')
    expect(without).not.toContain('group-active:text-print-paper')
  })
})

describe('the owner menu', () => {
  const owned = (viewerDid?: string | null) =>
    renderToStaticMarkup(
      <EventCard event={BASE} timeZone="UTC" viewerDid={viewerDid} />,
    )

  it('draws a menu on a card in the viewer’s own repo', () => {
    const html = owned(BASE.did)
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('Options for A show with a title')
  })

  it('draws none for another account, a signed-out viewer, or a surface that cannot say', () => {
    for (const viewerDid of ['did:plc:someone-else', null, undefined]) {
      expect(owned(viewerDid), String(viewerDid)).not.toContain(
        'aria-haspopup="menu"',
      )
    }
  })

  it('takes its own click without a z-index or a nested anchor', () => {
    const html = owned(BASE.did)
    const trigger = /<button[^>]*aria-haspopup="menu"[^>]*>/.exec(html)?.[0]
    expect(trigger).toMatch(/class="[^"]*\babsolute\b/)
    expect(trigger).not.toMatch(/\bz-/)
    expect(html.indexOf('aria-haspopup="menu"')).toBeGreaterThan(
      html.indexOf('after:inset-0'),
    )
    expect(html).not.toMatch(/<a\b[^>]*>(?:(?!<\/a>)[\s\S])*?<button\b/)
  })

  it('keeps the title clear of the trigger', () => {
    expect(rootClasses(owned(BASE.did))).not.toContain('pe-11')
    const header = (html: string) =>
      classLists(html, 'div').find((c) => c.includes('p-4')) ?? []
    expect(header(owned(BASE.did))).toContain('pe-11')
    expect(header(owned(null))).not.toContain('pe-11')
  })
})
