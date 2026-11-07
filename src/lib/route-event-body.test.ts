import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { EVENT_DETAIL_COLUMNS, EVENT_DETAIL_PROSE_CELL } from '#/lib/layout'
import { SRC, classNameOf, eachNode, parse } from '#/test/source-scan'

// VEN-1046, two claims about the event page that can only be stated about
// its source: where the link at the top of it goes, and which grid cells the
// body's four blocks land in.
//
// Source-reading, like route-event-cover.test.ts beside it: this route's
// component sits behind a loader, a server fn and a suspending query, and
// both claims are about attributes on elements rather than about anything a
// pure function returns. Read through the TypeScript parser rather than over
// the text, because the comments above these elements explain the decisions
// and quote the values they are not — a text scan finds "/events" in the
// prose and passes on it (see #/test/source-scan).
const ROUTE = join(SRC, 'routes', 'events.$did.$rkey.tsx')

type Element = ts.JsxOpeningElement | ts.JsxSelfClosingElement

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

/** The classes written on an element, as one string. */
function classesOf(element: Element): string {
  const className = classNameOf(element)
  return className ? className.getText() : ''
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
    // page. The label stays "All events", which is what is on the other
    // side of the link either way (VEN-1046).
    expect(attributeText(back[0], 'to')).toBe('"/"')
    expect(back[0].parent.getText()).toContain('All events')
  })
})

describe("the event page's body grid", () => {
  const source = parse(ROUTE)
  const all = elements(source)
  const body = all.find((element) =>
    classesOf(element).includes('EVENT_DETAIL_COLUMNS'),
  )

  it('lays its four blocks out on the grid from lib/layout', () => {
    expect(body).toBeDefined()
    // Two columns and two rows, and the row the cover and the prose share
    // is what caps one to the other.
    expect(EVENT_DETAIL_COLUMNS).toContain('lg:grid-cols-')
    expect(EVENT_DETAIL_PROSE_CELL).toContain('lg:row-start-1')
  })

  it('puts the cover and the description on the same row, in opposite columns', () => {
    // The cap, as placement: the cover is the only block in flow on row 1,
    // so it alone sizes it, and the prose cell stretches to whatever that
    // came to. Nothing measures the image (VEN-1046).
    const cover = all.find((element) => element.tagName.getText() === 'img')
    expect(cover).toBeDefined()
    expect(classesOf(cover as Element)).toContain('lg:row-start-1')
    expect(classesOf(cover as Element)).toContain('lg:col-start-2')
    expect(EVENT_DETAIL_PROSE_CELL).toContain('lg:col-start-1')
    // Stretched against the grid's own items-start, or the cell would be
    // only as tall as its (out-of-flow, so zero-height) contents and the
    // Read more would sit at the top of the image instead of its foot.
    expect(EVENT_DETAIL_PROSE_CELL).toContain('lg:self-stretch')
    expect(EVENT_DETAIL_PROSE_CELL).toContain('lg:relative')
    expect(EVENT_DETAIL_COLUMNS).toContain('items-start')
  })

  it('places every cell by column and row rather than by order', () => {
    // `order` cannot address a two-row grid, and the DOM order is load
    // bearing on its own: it is the stacked mobile reading order, cover →
    // facts → description → lineup, which is what the single-column flow
    // below lg falls back to.
    const written = all.map(classesOf).join(' ')
    expect(written).not.toContain('lg:order-')
    const rowTwo = all.filter((element) =>
      classesOf(element).includes('lg:row-start-2'),
    )
    // The facts under the cover, and the lineup under the description.
    expect(rowTwo).toHaveLength(2)
    const columns = rowTwo.map((element) =>
      classesOf(element).includes('lg:col-start-2') ? 2 : 1,
    )
    expect(new Set(columns)).toEqual(new Set([1, 2]))
  })
})
