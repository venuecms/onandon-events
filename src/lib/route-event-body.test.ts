import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { SRC, classNameOf, eachNode, parse } from '#/test/source-scan'
import type { Element } from '#/test/source-scan'

// VEN-1046, the two claims about the event page that can only be stated
// about its source: where the link at the top of it goes, and that the body
// below takes its grid cells from the one rule that decides them.
//
// Source-reading, like route-event-cover.test.ts beside it: this route's
// component sits behind a loader, a server fn and a suspending query, and
// both claims are about attributes on elements rather than about anything a
// pure function returns — what those functions answer is held by their own
// tests (eventDetailCells in layout.test.ts, coverCanCap in
// display.test.ts). Read through the TypeScript parser rather than over the
// text, because the comments above these elements explain the decisions and
// quote the values they are not — a text scan finds "/events" in the prose
// and passes on it (see #/test/source-scan).
const ROUTE = join(SRC, 'routes', 'events.$did.$rkey.tsx')

function elements(source: ts.SourceFile): Element[] {
  const out: Element[] = []
  eachNode(source, (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      out.push(node)
    }
  })
  return out
}

function attributeText(element: Element, name: string): string | undefined {
  for (const attribute of element.attributes.properties) {
    if (ts.isJsxAttribute(attribute) && attribute.name.getText() === name) {
      return attribute.initializer?.getText()
    }
  }
  return undefined
}

/** The class expression written on an element, as source text. */
function classesOf(element: Element): string {
  return classNameOf(element)?.getText() ?? ''
}

/**
 * The literal text an element wraps, with the whitespace between its child
 * nodes collapsed away. Only the JsxText children, so an icon beside the
 * words and a braced JSX comment among them are both left out — the words
 * are what a reader sees.
 */
function labelOf(element: Element): string {
  const wrapper = element.parent
  if (!ts.isJsxElement(wrapper)) return ''
  return wrapper.children
    .filter(ts.isJsxText)
    .map((child) => child.getText().trim())
    .filter(Boolean)
    .join(' ')
}

/**
 * Every literal word *anywhere* under an element, in source order — where
 * labelOf reads its direct children only. The publisher credit's words are
 * spread across the branches of a conditional ("Event listed by", then "via"
 * only when there are two names to join), so the phrase it reads is a fact
 * about the subtree rather than about one child list.
 */
function wordsIn(element: Element): string {
  const wrapper = element.parent
  if (!ts.isJsxElement(wrapper)) return ''
  const words: string[] = []
  eachNode(wrapper, (node) => {
    if (!ts.isJsxText(node)) return
    const text = node.getText().trim()
    if (text) words.push(text)
  })
  return words.join(' ')
}

describe('the link at the top of an event page', () => {
  const source = parse(ROUTE)
  // The one <Link> carrying the back arrow. Found by that icon rather than by
  // position: the page has several links (the venue, the map, the artists),
  // and the arrow is what makes this one the way back.
  const back = elements(source).filter(
    (element) =>
      element.tagName.getText() === 'Link' &&
      element.parent.getText().includes('<ArrowLeft'),
  )

  it('is the only back link on the page', () => {
    expect(back).toHaveLength(1)
  })

  it('goes to For You, not to the All Events listing', () => {
    // It used to go to /events — the search surface, with its own filter
    // params — while every way into an event page comes off the landing
    // page (VEN-1046).
    expect(attributeText(back[0], 'to')).toBe('"/"')
  })

  it('is labelled for the events on the other side, not for one feed', () => {
    // Plain "Events": the link lands on For You, so "All events" named a
    // listing it does not reach, and "For You" would name a feed a
    // signed-out visitor's first page has not got yet (VEN-1046).
    expect(labelOf(back[0])).toBe('Events')
  })
})

// VEN-1055, the two claims about the event page's header that are about
// which value reaches which element rather than about what a function
// returns. headingPlace's own answers are held by links.test.ts and
// MapPlaceLink's markup by map-link.test.tsx; what is only stateable here is
// that the route wires them to each other.
describe("the event page's heading place", () => {
  const source = parse(ROUTE)
  const place = elements(source).filter(
    (element) => element.tagName.getText() === 'MapPlaceLink',
  )

  it('is the one place on the heading line', () => {
    expect(place).toHaveLength(1)
  })

  it('names the location the record gives, not the publisher’s venue', () => {
    // The line used to read `venue.name ?? …`, which put "FRIM" — the site
    // that listed the event — where the room belongs. The sidecar's venue
    // is now only the fallback, which is headingPlace's second argument.
    const text = source.getText()
    // The *raw* sidecar name as the fallback, not eventVenueLine's `name`:
    // that one is null whenever the account label matches the venue, so a
    // venue publishing its own events under its own name would leave this
    // line empty where the record locates nothing named (VEN-1055).
    expect(text).toContain('headingPlace(lines, event.venueName)')
    expect(text).not.toContain('headingPlace(lines, venue.name)')
    expect(attributeText(place[0], 'name')).toBe('{place.name}')
  })

  it('opens the same map the address block links to', () => {
    // `place.map` comes off the same addressLines fold the block below
    // renders, so the heading and the [ map ] link under the address can
    // never send a viewer to two different places.
    expect(attributeText(place[0], 'target')).toBe('{place.map}')
    expect(source.getText()).toContain('addressLines(event.locations)')
  })
})

describe("the event page's publisher credit", () => {
  const source = parse(ROUTE)
  const all = elements(source)
  // The sentence: the element wrapping the words, found by them rather than
  // by tag — it stopped being the <Link> when the link narrowed to the
  // account alone (VEN-1055).
  const credit = all.filter(
    (element) =>
      element.tagName.getText() === 'span' &&
      wordsIn(element).startsWith('Event listed by'),
  )
  // The anchors inside it, in source order.
  const links = credit.flatMap((element) => {
    const out: Element[] = []
    eachNode(element.parent, (node) => {
      if (
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        node.tagName.getText() === 'Link'
      ) {
        out.push(node)
      }
    })
    return out
  })

  it('is the one credit in the control row', () => {
    expect(credit).toHaveLength(1)
  })

  it('reads "listed by <venue> via <account>"', () => {
    // A VenueCMS site with no atproto account of its own publishes through
    // the shared venuecms.com identity, so this read "Event listed by
    // VenueCMS" and the site that listed the event was named nowhere
    // (VEN-1055). Both names now, in the app's site-via-account phrasing.
    // Every fixed word under the credit, in source order: the two halves of
    // the sentence, then the fallback for a page that knows neither name.
    expect(wordsIn(credit[0])).toBe('Event listed by via Venue page')
    const rendered = new Set<string>()
    eachNode(credit[0].parent, (node) => {
      if (ts.isJsxExpression(node) && ts.isJsxElement(node.parent)) {
        const text = node.expression?.getText()
        if (text) rendered.add(text)
      }
    })
    expect(rendered).toContain('venue.name')
    expect(rendered).toContain('venue.account')
  })

  it('credits on either name, not only on a resolved account', () => {
    // The heading no longer shows the sidecar's venue, so this is the one
    // place it is named — and a repo the appview cannot resolve has no
    // account label at all. Gated on the account alone, such a page fell
    // back to "Venue page" and dropped "FRIM" entirely (VEN-1055).
    expect(credit[0].parent.getText()).toContain('venue.name || venue.account')
  })

  it('links the account, never the venue credited beside it', () => {
    // The VEN-844 rule: /venues/$did is the *publishing repo's* page, and
    // the repo may be an aggregator carrying many venues' events — so link
    // text naming one of them points a name at a page about something else.
    // eventVenueLine documents `name` as not-a-link for exactly this; what
    // can go wrong here is the sentence being wrapped in one anchor, which
    // would put the credited venue inside the account's link.
    const linked = links.map((link) => wordsIn(link) || link.parent.getText())
    expect(linked).toHaveLength(2)
    // The account, as the only name in its anchor…
    expect(linked[0]).toContain('venue.account')
    expect(linked[0]).not.toContain('venue.name')
    // …and the fallback for a page that knows neither name, which names its
    // destination rather than claiming a credit it hasn't got.
    expect(linked[1]).toBe('Venue page')
  })

  it('shows the credit glyph only when the sentence leads somewhere', () => {
    // Narrowing the anchor to the account leaves one reachable state with
    // no link in the row at all — a venue credited from the sidecar whose
    // account the appview could not resolve. The glyph says "this goes
    // somewhere", so it is gated on the same condition the links are.
    const glyphs: string[] = []
    eachNode(credit[0].parent, (node) => {
      if (
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        node.tagName.getText() === 'ExternalLink'
      ) {
        const branch = node.parent.parent
        glyphs.push(
          ts.isConditionalExpression(branch) ? branch.condition.getText() : '',
        )
      }
    })
    expect(glyphs).toEqual(['venue.account || !venue.name'])
  })

  it('can wrap a sentence holding two uncapped names', () => {
    // `wrap-anywhere` breaks only *within* a flex item; without a wrap on
    // the row itself the four items are one unbreakable line (VEN-990).
    expect(classesOf(credit[0])).toContain('flex-wrap')
  })
})

describe("the event page's body grid", () => {
  const source = parse(ROUTE)
  const all = elements(source)
  const written = all.map(classesOf)

  it('lays its blocks out on the grid from lib/layout', () => {
    expect(written.some((c) => c.includes('EVENT_DETAIL_COLUMNS'))).toBe(true)
  })

  it('takes every cell from the one placement rule, not from six constants', () => {
    // Where a block goes depends on whether the description is capped —
    // the whole body changes shape, not the prose alone. That rule is
    // eventDetailCells, tested over both shapes in layout.test.ts; what
    // this guard holds is that the route asks it for all six, rather than
    // writing a column or a row into the JSX where no condition can reach
    // it.
    expect(written.filter((c) => c.includes('cells.'))).toHaveLength(6)
    for (const classes of written) {
      if (classes.includes('cells.')) continue
      expect(classes).not.toContain('lg:row-start-')
      expect(classes).not.toContain('lg:col-start-')
    }
  })

  it('places the cells by column and row rather than by order', () => {
    // `order` cannot address a two-row grid, and the DOM order is load
    // bearing on its own: it is the stacked mobile reading order, cover →
    // facts → description → lineup, which is what the single-column flow
    // below lg falls back to.
    expect(written.join(' ')).not.toContain('lg:order-')
  })

  it('caps the description only to a cover that can reserve its height', () => {
    // coverCanCap, not `cover`: a cover carrying no width/height reserves
    // no row height until its bytes arrive, and the cap is that row's
    // height (see its own tests in display.test.ts). Folded together with
    // the expanded flag, because the body is laid out around the same
    // answer — so the component is told the verdict, not the inputs.
    const prose = all.find(
      (element) => element.tagName.getText() === 'EventDescription',
    )
    expect(prose).toBeDefined()
    expect(attributeText(prose as Element, 'clipped')).toBe('{capped}')
    // Prose to cap, a cover that can hold the cap, a reader who has not
    // expanded — and a clip that is actually hiding something. A portrait
    // poster makes the capped row most of a screen tall, and holding the
    // body in that shape for a description short enough to fit inside it
    // strands the lineup at the image's bottom edge.
    const text = source.getText()
    for (const term of [
      'description !== null',
      'coverCanCap(cover)',
      '!body.expanded',
      '!body.fits',
    ]) {
      expect(text).toContain(term)
    }
    // And the same verdict shapes the grid, so the two can never disagree.
    expect(
      written.filter((c) => c === 'cells.narrow' || c === 'cells.media'),
    ).toHaveLength(2)
  })
})
