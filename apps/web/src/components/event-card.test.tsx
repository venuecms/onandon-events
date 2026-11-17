import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { EVENT_CARD_BOX } from '#/lib/layout'
import type { ComponentProps, ReactNode } from 'react'
import type { VenueEvent } from '#/lib/events/types'

// The card's only router dependency is the Link it renders as, and a Link
// outside a RouterProvider throws on the first hook. An anchor stands in for
// it: what these tests read is the class list the card computes, which the
// Link puts on the element verbatim. `to`/`params` are the router's own
// props, so they are pulled out of the spread rather than landing on the
// <a> as unknown attributes.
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

// The owner menu's delete hook reaches a server function at import time and a
// query client at render, neither of which belongs in a static render. What
// this file is about is which cards carry the menu at all; what the row does
// when it is pressed is use-delete-event's own suite.
vi.mock('#/lib/events/use-delete-event', () => ({
  useEventDelete: () => ({
    pending: false,
    error: null,
    remove: vi.fn(),
    forget: vi.fn(),
  }),
}))

const { EventCard } = await import('./event-card')

// VEN-1010: a card used to take its height from whether a cover resolved —
// `aspect-[3/4]` with a photo, a 230px floor without one. In the event grid
// that reads as rows of two different heights (measured on production at
// 1280px: 391px for any row holding a photo, 230px for a row without one),
// because a grid row is as tall as its tallest item and stretch pulls the
// short cards up to it. In the For You feed it is worse: index.tsx wraps each
// card in its own `flex flex-col`, so grid stretch never reaches the card and
// a 230px card sits beside a 391px one in the same row.
//
// So the invariant is that the box is the same shape either way. Asserted on
// the whole class list rather than by spotting an `aspect-*` class: anything
// that sizes the box differently for one of the two — a height, a floor, a
// padding — breaks the thing the issue is about, and only comparing the
// lists catches all of them.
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

/**
 * The classes on the card's root element, found by its `data-slot` rather
 * than by assuming the root is still an anchor — the same reason the skeleton
 * card carries one. Whether the card renders as a Link, a button or a div is
 * not what any of this is about, and a tag-name match would fail here as an
 * unreadable "no class attribute" if that ever changed.
 */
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
  // A cover resolves from the record's media[] CID plus the event's DID —
  // see eventCoverCandidates. The imageless case is the same record with no
  // media[] and no artist image, which is most of the corpus.
  const withPhoto = render({
    ...BASE,
    image: { cid: 'bafkreiexamplecoverblobcid', alt: '' },
  })
  const without = render(BASE)

  it('renders the two cases the issue is about', () => {
    // Guards the fixture, not the card: if the cover stopped resolving, both
    // renders would be the imageless one and every assertion below would
    // pass without comparing anything.
    expect(withPhoto).toContain('<img')
    expect(without).not.toContain('<img')
  })

  it('sizes the box the same way in both', () => {
    expect(rootClasses(without)).toEqual(rootClasses(withPhoto))
  })

  it('takes its height from the portrait ratio, not from its content', () => {
    // A ratio, specifically: the box has to resolve a height from its own
    // width so that a card with a one-line title and no chips is as tall as
    // its neighbours. A `min-h-*` floor cannot do that — it is what shipped,
    // and 230px is shorter than every column width in the grid produces.
    //
    // Which also rules out keeping a floor *alongside* the ratio as a guard
    // against a maximally-loaded card outgrowing its box in the narrow For
    // You track. A ratio plus `overflow-hidden` can clip where the old floor
    // could not, and in that track it does: 332px of content (3-line title,
    // venue, 3 artists + the overflow chip, 4 tags) in a box of 247/264/304px
    // at 1024/1280/1536. Photo cards already clip there by 59/42/2px, so the
    // shortfall is the feed grid's column count — but this change is what
    // extends it to imageless cards, which is most of the corpus, so it is
    // filed as its own follow-up rather than written off as pre-existing.
    // (Not yet visible: 48 production cards surveyed, none carries a chip.)
    //
    // A floor would not have bought the time anyway — measured on production
    // markup, `min-height: fit-content` changes nothing at those widths,
    // because in these grids it resolves against the stretch size.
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

// VEN-1032 put a verified tick and a FOLLOW pill on the card's venue line.
// VEN-1055 took the pill off again; the tick stayed, and is still opt-in, so
// a surface that doesn't pass a claimed name renders the card it rendered
// before.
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
    // The claimed name replaces the location on the line as well as being
    // what the tick vouches for — a tick beside `locations[]` would be
    // claiming a room is a verified venue (see venueLine).
    expect(html).toContain('Fylkingen is a verified venue')
    expect(html).not.toContain('The Venue')
  })

  it('refuses to tick a room, however claimed the publisher is', () => {
    // A claim with no name of its own leaves the line as the location, and
    // the tick has to come off with it.
    const html = renderToStaticMarkup(
      <EventCard event={BASE} timeZone="UTC" claimedName={null} />,
    )
    expect(html).toContain('The Venue')
    expect(html).not.toContain('verified venue')
  })

  it('carries no follow control, however loaded the card is', () => {
    // VEN-1055. The pill came off every card: the surface that drew it is
    // For You, and a card is in For You *because* its publisher is already
    // followed — so the control was overwhelmingly offering a thing that was
    // already done. Following moved to the event page, one click in, where
    // there is room to say whose repo is being followed.
    //
    // Asserted on the most loaded card there is (cover, claimed name, tick,
    // chips), since that is the fixture a re-added pill would appear on, and
    // on the three strings any follow control in this app renders.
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
    // The reason the card stopped being a <Link> at the root: a control
    // inside an <a> is interactive content inside a link, which the HTML
    // content model forbids and browsers disagree about. It was the FOLLOW
    // pill that forced it; the tag chips are anchors of their own and hold
    // it in place now that the pill is gone. The title's anchor spans the
    // box through an ::after instead.
    const html = renderToStaticMarkup(<EventCard event={BASE} timeZone="UTC" />)
    expect(html, 'the fixture has to carry a chip to nest').toMatch(
      /href="\/events\?tag=punk"/,
    )
    // `<a\b` and not `<a`, which also opens `<article>` — the card's own
    // root, which every nesting test would then match against itself.
    expect(html, 'an anchor nested inside an anchor').not.toMatch(
      /<a\b[^>]*>(?:(?!<\/a>)[\s\S])*?<a\b/,
    )
    // And the stretched link is what makes the rest of the card clickable,
    // so it cannot be dropped as "just a hover style".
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
    // `relative` alone paints them over the title's ::after, so the chip takes
    // the click. A z-index here would be the lid the next test forbids.
    const html = renderToStaticMarkup(<EventCard event={BASE} timeZone="UTC" />)
    const chip = html.match(/<a[^>]*href="\/events\?tag=punk"[^>]*>/)?.[0]
    expect(chip).toMatch(/class="[^"]*\brelative\b/)
    expect(chip).not.toMatch(/\bz-/)
  })

  it('leaves nothing stacked above the link that spans the card', () => {
    // The stretched link's `::after` lives inside the title block, so any
    // *sibling* block that takes a z-index becomes a layer painted over it —
    // and a descendant's z-index cannot climb back out of its ancestor's
    // stacking context. The first pass put `z-10` on both content blocks to
    // lift them off the cover, which silently killed the click target over
    // the bottom strip of every card (the chips, 32–75px tall and full
    // width).
    //
    // The fix is the other direction: the card is `isolate`, the cover
    // layers are `-z-10`, and in-flow content paints above them with no
    // layer of its own. So the invariant is that the only z-index anywhere
    // in a card is negative — anything positive is a lid.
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
    // And the card has to be the stacking context those negatives are
    // measured against, or they fall through it to behind the page.
    expect(rootClasses(html)).toContain('isolate')
  })
})

/** The class list of every `tag` element in the markup, in document order. */
function classLists(html: string, tag: string): string[][] {
  const out: string[][] = []
  for (const [open] of html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'gi'))) {
    const match = /class="([^"]*)"/.exec(open)
    out.push(match ? match[1].split(/\s+/).filter(Boolean) : [])
  }
  return out
}

// VEN-1032 follow-up: at rest a cover prints as a high-key grey, and on
// hover the photograph itself is underneath. The header's ink inverts with it,
// so the two have to share the same states and the same speed.
describe('the cover reveals in colour on hover', () => {
  // The loaded card, not the bare one: the verified tick rides the same
  // block as the title, so a fixture without it would leave the surfaces
  // that draw it unguarded.
  const html = renderToStaticMarkup(
    <EventCard
      event={{ ...BASE, image: { cid: 'bafkreiexamplecoverblobcid' } }}
      timeZone="UTC"
      claimedName="Fylkingen"
    />,
  )
  const cover = classLists(html, 'img')[0] ?? []

  it('prints a grey at rest and the photograph on hover', () => {
    // The filter and the wash are one gesture: `grayscale` with the photo at
    // 55% over the card's own surface is the print, and dropping either half
    // alone leaves a washed-out colour photo or a full-strength grey one.
    for (const resting of ['grayscale', 'contrast-125', 'opacity-55']) {
      expect(cover, 'the at-rest print').toContain(resting)
    }
    // Tailwind v4 gates `hover` behind `@media (hover: hover)`, so a card
    // cannot stick in the revealed state after a tap. `active` is the touch
    // state: colour while the finger is down, gone when it lifts.
    //
    // `has-focus-visible` and not `focus-within`, which is the mistake this
    // asserts against: focus-within matches a control the viewer *tapped*
    // (the FOLLOW pill when this was written, a tag chip now), so it would
    // latch the reveal on exactly the devices the media query above was
    // protecting. A tap or a click is not `:focus-visible`.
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
    // The grain and the legibility wash sit over the cover, so a reveal that
    // only unfiltered the <img> would show a grained, washed colour photo —
    // which is not the photo. Found by their own negative z-index rather than
    // by position in the markup: these are the layers the card paints behind
    // its content, whatever order they end up in.
    //
    // -z-10 and not every negative layer: the duotone wash is at -z-20,
    // *under* the photo, and an opaque photograph covers it without a
    // transition of its own — see the test below.
    const layers = classLists(html, 'div').filter((c) => c.includes('-z-10'))
    expect(layers.length, 'the grain and the wash').toBe(2)
    for (const layer of layers) {
      expect(layer).toContain('group-hover:opacity-0')
      expect(layer).toContain('group-active:opacity-0')
      expect(layer).toContain('group-has-focus-visible:opacity-0')
    }
  })

  it('pulls the at-rest cover in ink rather than in neutral grey', () => {
    // VEN-1038's third ask. `grayscale` on its own leaves the photograph as
    // the one element on the card that ignores the theme: choose a blue ink
    // and every surface around it turns faintly blue while the cover stays a
    // grey rectangle.
    const wash = classLists(html, 'div').find((c) => c.includes('-z-20'))
    expect(wash, 'the duotone wash').toBeDefined()
    expect(wash).toContain('bg-foreground/12')

    // Under the photo, which is the only place it can tint the print: the
    // photo sits at `opacity-55`, so the wash is half of what you see at
    // rest, and a layer on *top* would tint the revealed colour photograph
    // too. That also means it needs no reveal state — an opaque photograph
    // covers it — so it must not carry one, or the card animates a layer
    // nobody can see.
    expect(wash).not.toContain('group-hover:opacity-0')

    // And a card with no photograph has nothing to pull in two inks.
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
    // The block, which the title inherits from, and the two lines that set a
    // colour of their own and so would not follow it.
    const block = classLists(html, 'div').find((c) => c.includes('p-4'))
    inverted(block ?? [])
    const lines = classLists(html, 'p')
    expect(lines).toHaveLength(2)
    for (const line of lines) inverted(line)
  })

  it('leaves the coverless card alone', () => {
    // Same layer, opposite rule: with no photo under it the grain *is* the
    // card's surface, and fading it on hover would blank the card. Nor can
    // that card take the inverted ink, which would be white on a light
    // surface.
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

// VEN-1145: the card offers its own author a delete, and nobody else. Which
// cards those are is the surface's answer, not the card's — a feed that cannot
// say who is looking passes nothing, and every assertion above renders that
// card, so this block is the whole of the difference.
describe('the owner menu', () => {
  const owned = (viewerDid?: string | null) =>
    renderToStaticMarkup(
      <EventCard event={BASE} timeZone="UTC" viewerDid={viewerDid} />,
    )

  it('draws a menu on a card in the viewer’s own repo', () => {
    const html = owned(BASE.did)
    expect(html).toContain('aria-haspopup="menu"')
    // Named for the card it is on: a grid of these is otherwise a page of
    // identically named buttons.
    expect(html).toContain('Options for A show with a title')
  })

  it('draws none for another account, a signed-out viewer, or a surface that cannot say', () => {
    for (const viewerDid of ['did:plc:someone-else', null, undefined]) {
      expect(owned(viewerDid), String(viewerDid)).not.toContain(
        'aria-haspopup="menu"',
      )
    }
  })

  // The same invariant the stretched link's own tests state, re-asserted on the
  // one control that sits over the cover: the trigger paints above the title's
  // `::after` by coming later in the DOM, and a z-index would make it a lid
  // over the rest of the card instead.
  it('takes its own click without a z-index or a nested anchor', () => {
    const html = owned(BASE.did)
    const trigger = /<button[^>]*aria-haspopup="menu"[^>]*>/.exec(html)?.[0]
    expect(trigger).toMatch(/class="[^"]*\babsolute\b/)
    expect(trigger).not.toMatch(/\bz-/)
    // After the title block, or it paints under the link that spans the card.
    expect(html.indexOf('aria-haspopup="menu"')).toBeGreaterThan(
      html.indexOf('after:inset-0'),
    )
    expect(html).not.toMatch(/<a\b[^>]*>(?:(?!<\/a>)[\s\S])*?<button\b/)
  })

  it('keeps the title clear of the trigger', () => {
    // The title clamps to three lines across the full width of the header
    // block, so without the inset it runs under the dots.
    expect(rootClasses(owned(BASE.did))).not.toContain('pe-11')
    const header = (html: string) =>
      classLists(html, 'div').find((c) => c.includes('p-4')) ?? []
    expect(header(owned(BASE.did))).toContain('pe-11')
    // And the inset is the menu's cost, not every card's.
    expect(header(owned(null))).not.toContain('pe-11')
  })
})
