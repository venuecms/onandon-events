import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { SRC, classNameOf, eachNode, parse } from '#/test/source-scan'
import type { Element } from '#/test/source-scan'
import { en } from '#/lib/i18n/messages'

// VEN-1046, the two claims about the event page that can only be stated
// about its source: where the link at the top of it goes, and that the body
// below takes its grid cells from the one rule that decides them.
//
// Source-reading, like route-event-cover.test.ts beside it: this route's
// component sits behind a loader, a server fn and a suspending query, and
// both claims are about attributes on elements rather than about anything a
// pure function returns — what those functions answer is held by their own
// tests (eventDetailCells in layout.test.ts, descriptionClip in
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
// The link's visible label, as it is written in the source.
//
// Reads `{…}` expressions as well as bare text, because since VEN-1096 the
// label is a `t('event.breadcrumb')` call rather than the word "Events". The
// expression's own source text is returned, which is what lets the caller
// assert the key — the words behind it live in the catalog.
function labelOf(element: Element): string {
  const wrapper = element.parent
  if (!ts.isJsxElement(wrapper)) return ''
  return wrapper.children
    .filter(
      (child): child is ts.JsxText | ts.JsxExpression =>
        ts.isJsxText(child) || ts.isJsxExpression(child),
    )
    .map((child) => child.getText().trim())
    .filter(Boolean)
    .join(' ')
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
    //
    // Asserted as the catalog key rather than the word, since VEN-1096: this
    // suite reads the route's source, where the label is now a `t(...)` call.
    // The English behind the key is held by messages/en.ts, and that it is
    // translated at all by messages/parity.test.ts — so what is worth pinning
    // here is still the choice of *which* label, which the key names outright.
    expect(labelOf(back[0])).toBe("{t('event.breadcrumb')}")
    expect(en['event.breadcrumb']).toBe('Events')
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

  it('takes the description’s cap from the one rule that decides it', () => {
    // descriptionClip, which folds "which cap can this cover carry" in
    // with the reader's own expansion and the measured verdict — so the
    // component is told which cap is on, not the inputs it would have to
    // re-derive it from (its own tests are in display.test.ts).
    const prose = all.find(
      (element) => element.tagName.getText() === 'EventDescription',
    )
    expect(prose).toBeDefined()
    expect(attributeText(prose as Element, 'clip')).toBe('{clip}')
    // Prose to cap, the cover the chain is currently on, a reader who has
    // not expanded — and a clip that is actually hiding something. A
    // portrait poster makes the capped row most of a screen tall, and
    // holding the body in that shape for a description short enough to fit
    // inside it strands the lineup at the image's bottom edge.
    const text = source.getText()
    for (const term of [
      'hasDescription: description !== null',
      'expanded: body.expanded',
      'fits: body.fits',
    ]) {
      expect(text).toContain(term)
    }
    // And the cover itself, which is the input VEN-1065 is *about*: whether
    // the row cap is available at all is a question about the candidate the
    // chain is currently showing, so it has to be `cover` — the one the
    // coverIndex picked, stepped down past every blob that failed to load —
    // and not `covers[0]`, which is the dead one, nor nothing at all, which
    // would put every event on the fixed cap. Read off the call's own
    // argument list rather than the whole file, where `cover` appears in
    // the hero's JSX regardless.
    const call = /descriptionClip\(\{[^}]*\}\)/.exec(text)?.[0]
    expect(call).toBeDefined()
    expect(call).toMatch(/(^|[^.\w])cover,/)
    // No second opinion about the cap anywhere in the route: the gate the
    // component used to be handed piecemeal now lives behind that one call.
    expect(text).not.toContain('coverCanCap(')
  })

  it('reshapes the body for the cover cap alone, not for any cap', () => {
    // Only the row cap takes the prose out of flow, so only it needs the
    // split rows the facts and the lineup drop to (VEN-1065). Handing
    // eventDetailCells a plain "is there a cap" would put the body in its
    // split shape for a fixed-height clip, stranding the facts below a
    // column that ends at the image.
    const text = source.getText()
    expect(text).toContain("eventDetailCells(clip === 'cover')")
    // And the same verdict shapes the grid, so the two can never disagree.
    expect(
      written.filter((c) => c === 'cells.narrow' || c === 'cells.media'),
    ).toHaveLength(2)
  })
})
