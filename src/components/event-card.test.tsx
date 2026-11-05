import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { EVENT_CARD_BOX } from '#/lib/layout'
import { composite, contrast, cssToken } from '#/test/theme'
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
    search?: { tag?: string }
  } & ComponentProps<'a'>): ReactNode => (
    <a href={search?.tag ? `${to}?tag=${search.tag}` : to} {...rest} />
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

// VEN-1032: the Riso-Style frames put a verified tick and a FOLLOW pill on
// the card's venue line. Both are opt-in, so every surface that doesn't pass
// them renders the card it rendered before.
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

  it('draws the follow pill only where the viewer state is known', () => {
    const noop = () => {}
    // `venueClaimed` is a different question from `venueFollowing`, so a
    // card can carry either, both or neither.
    expect(
      renderToStaticMarkup(
        <EventCard event={BASE} timeZone="UTC" venueFollowing={false} />,
      ),
      'a pill with nowhere to report a confirmed write is no pill',
    ).not.toContain('<button')
    const following = renderToStaticMarkup(
      <EventCard
        event={BASE}
        timeZone="UTC"
        venueFollowing
        onVenueFollowingChange={noop}
      />,
    )
    expect(following).toContain('aria-pressed="true"')
    expect(following).toContain('Following')
    const not = renderToStaticMarkup(
      <EventCard
        event={BASE}
        timeZone="UTC"
        venueFollowing={false}
        onVenueFollowingChange={noop}
      />,
    )
    expect(not).toContain('aria-pressed="false"')
    expect(not).toContain('>Follow<')
  })

  it('keeps the pill out of the card link rather than inside it', () => {
    // The reason the card stopped being a <Link> at the root. A <button>
    // inside an <a> is interactive content inside a link: the HTML content
    // model forbids it and browsers disagree about what a click does. The
    // title's anchor spans the box through an ::after instead.
    const html = renderToStaticMarkup(
      <EventCard
        event={BASE}
        timeZone="UTC"
        venueFollowing={false}
        onVenueFollowingChange={() => {}}
      />,
    )
    expect(html).toContain('<button')
    expect(html, 'a button nested inside an anchor').not.toMatch(
      /<a[^>]*>(?:(?!<\/a>)[\s\S])*?<button/,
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
        venueFollowing={false}
        onVenueFollowingChange={() => {}}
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

/**
 * The markup of the `tag` element opened at `start`, found by counting tag
 * depth rather than by the next closing tag — the block this is used on
 * holds nested divs, and a non-greedy match would end at the first of them.
 */
function blockAt(html: string, start: number, tag: string): string {
  const pattern = new RegExp(`<${tag}\\b|</${tag}>`, 'g')
  pattern.lastIndex = start
  let depth = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(html)) !== null) {
    depth += match[0].startsWith('</') ? -1 : 1
    if (depth === 0) return html.slice(start, pattern.lastIndex)
  }
  throw new Error(`unclosed <${tag}> at ${start}`)
}

// VEN-1032 follow-up: at rest a cover prints as a high-key grey, and on
// hover the photograph itself is underneath. Four things move together and
// the fourth is the one that breaks quietly — the wash over the photo is
// what holds the header's ink up, so taking it off is also taking away the
// backing for three lines of text sitting on an arbitrary photograph.
describe('the cover reveals in colour on hover', () => {
  // The loaded card, not the bare one: the tick and the FOLLOW pill ride
  // the same block as the title, so a fixture without them would leave the
  // one surface that draws them (For You) unguarded.
  const html = renderToStaticMarkup(
    <EventCard
      event={{ ...BASE, image: { cid: 'bafkreiexamplecoverblobcid' } }}
      timeZone="UTC"
      claimedName="Fylkingen"
      venueFollowing={false}
      onVenueFollowingChange={() => {}}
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
    // cannot stick in the revealed state after a tap — and a viewer who
    // never points at one would then have no way to the photo at all, which
    // is what the second state is for.
    //
    // `has-focus-visible` and not `focus-within`, which is the mistake this
    // asserts against: focus-within matches a *tapped* FOLLOW pill, so it
    // would latch the reveal on exactly the devices the media query above
    // was protecting. A tap or a click on a button is not `:focus-visible`.
    expect(cover.filter((c) => c.includes('focus-within:'))).toEqual([])
    for (const state of ['group-hover', 'group-has-focus-visible']) {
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
    const layers = classLists(html, 'div').filter((c) => c.includes('-z-10'))
    expect(layers.length, 'the grain and the wash').toBe(2)
    for (const layer of layers) {
      expect(layer).toContain('group-hover:opacity-0')
      expect(layer).toContain('group-has-focus-visible:opacity-0')
    }
  })

  it('leaves the coverless card alone', () => {
    // Same layer, opposite rule: with no photo under it the grain *is* the
    // card's surface, and fading it on hover would blank the card. Nor does
    // that card want the ink panel below — most of the corpus has no cover,
    // and there the panel is a paper block appearing over the grain on hover
    // for no reason a viewer could read.
    const without = render(BASE)
    const layers = classLists(without, 'div').filter((c) =>
      c.includes('riso-grain'),
    )
    expect(layers.length).toBe(1)
    expect(layers[0]).not.toContain('group-hover:opacity-0')
    expect(without).not.toContain('group-hover:bg-background')
  })

  it("keeps the header's ink readable over whatever the photo is", () => {
    // The claim the reveal has to earn. Once the wash is gone the date,
    // title and venue line sit on a photograph nothing here chose, so the
    // worst case is a black frame — and a gradient cannot be shown to clear
    // anything, because its alpha at the title's own band depends on how
    // many lines the title took. A flat panel can.
    const open = /<div [^>]*group-hover:bg-background[^>]*>/.exec(html)
    if (!open) throw new Error('no hover panel behind the header block')
    const panel = blockAt(html, open.index, 'div')
    const classes = (/class="([^"]*)"/.exec(open[0])?.[1] ?? '').split(/\s+/)

    // It has to be the block holding every one of them, not some other div.
    expect(panel).toContain('A show with a title')
    expect(panel).toContain('Fylkingen')
    expect(panel).toMatch(/\d{1,2}:\d{2}|DEC|Dec/i)
    expect(panel, 'the verified tick').toContain('fill-verified')
    expect(panel, 'the follow pill').toContain('aria-pressed')

    const alphaOf = (token: string, source: string[]): number => {
      const hit = source
        .map((c) => new RegExp(`(?:^|:)${token}(?:/(\\d+))?$`).exec(c))
        .find((m) => m !== null)
      if (!hit) throw new Error(`no ${token} in ${source.join(' ')}`)
      // `.at`, not `[1]`: the group is optional, so it is undefined for a
      // bare `bg-background` — which TypeScript types as `string` on an
      // index read and the truth of on an `.at` one.
      const alpha = hit.at(1)
      return alpha === undefined ? 1 : Number(alpha) / 100
    }

    // The paper, at the alpha the markup actually sets, over the worst photo
    // there is. `bg-background` and not `bg-card`: the panel reads as the
    // page showing through the photo.
    const paper = composite(
      cssToken('background'),
      alphaOf('bg-background', classes),
      '#000000',
    )

    // Every ink printed on it. `text-foreground` with no slash is alpha 1,
    // and so is the title, which carries no colour class at all and
    // inherits the body's — hence the 1 seeded here.
    const inks = new Set([1])
    for (const [, alpha] of panel.matchAll(/text-foreground\/(\d+)\b/g)) {
      inks.add(Number(alpha) / 100)
    }
    expect(inks.size, 'the inks the panel holds up').toBeGreaterThan(1)

    for (const alpha of inks) {
      const ink = composite(cssToken('foreground'), alpha, paper)
      expect(
        contrast(ink, paper),
        `foreground at ${alpha} on ${paper}`,
        // 4.5:1 and not 3:1 throughout: the smallest line here is the
        // 11px date, and the venue line is 14px — neither is large text.
      ).toBeGreaterThanOrEqual(4.5)
    }

    // And nothing in this block may use the muted ink, which is the one
    // colour in the theme that cannot clear 4.5:1 on a panel this thin
    // (#6b6b6b over a 95% panel on black is about 3.9:1). The loop above
    // would not catch it — it only reads the inks that are there.
    expect(panel).not.toContain('text-muted-foreground')

    // The tick is on this line too, and it is a graphic that carries
    // meaning rather than text, so WCAG 1.4.11's 3:1 is its bar.
    // theme.test.ts already holds --verified to that on every *opaque*
    // surface a venue name lands on; the panel is a new one, and it is the
    // darkest, because the photo under it is unbounded.
    expect(
      contrast(cssToken('verified'), paper),
      `the verified tick on ${paper}`,
    ).toBeGreaterThanOrEqual(3)

    // Not asserted, and deliberately: the FOLLOW pill's `border-foreground/40`
    // is 2.4:1 here. It is 2.6:1 on the at-rest card too — the pill's outline
    // was already below 1.4.11 before the reveal existed, on every surface it
    // draws on, so tightening it is a change to the pill everywhere rather
    // than part of this one. Its *label* is in the loop above.
  })
})
