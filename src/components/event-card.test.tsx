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
    ...rest
  }: { to: string; params?: unknown } & ComponentProps<'a'>): ReactNode => (
    <a href={to} {...rest} />
  ),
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
