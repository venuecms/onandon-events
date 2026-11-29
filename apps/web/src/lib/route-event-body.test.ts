import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { SRC, classNameOf, eachNode, parse } from '#/test/source-scan'
import type { Element } from '#/test/source-scan'
import { en } from '#/lib/i18n/messages'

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

function classesOf(element: Element): string {
  return classNameOf(element)?.getText() ?? ''
}

/** Returns `{…}` expressions as source text, so the caller can assert the catalog key. */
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
  const back = elements(source).filter(
    (element) =>
      element.tagName.getText() === 'Link' &&
      element.parent.getText().includes('<ArrowLeft'),
  )

  it('is the only back link on the page', () => {
    expect(back).toHaveLength(1)
  })

  it('goes to For You, not to the All Events listing', () => {
    expect(attributeText(back[0], 'to')).toBe('"/"')
  })

  it('is labelled for the events on the other side, not for one feed', () => {
    expect(labelOf(back[0])).toBe("{t('event.breadcrumb')}")
    expect(en['event.breadcrumb']).toBe('Events')
  })
})

describe("the event page's heading place", () => {
  const source = parse(ROUTE)
  const place = elements(source).filter(
    (element) => element.tagName.getText() === 'MapPlaceLink',
  )

  it('is the one place on the heading line', () => {
    expect(place).toHaveLength(1)
  })

  it('names the location the record gives, not the publisher’s venue', () => {
    const text = source.getText()
    expect(text).toContain('headingPlace(lines, event.venueName)')
    expect(text).not.toContain('headingPlace(lines, venue.name)')
    expect(attributeText(place[0], 'name')).toBe('{place.name}')
  })

  it('opens the same map the address block links to', () => {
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
    expect(written.filter((c) => c.includes('cells.'))).toHaveLength(6)
    for (const classes of written) {
      if (classes.includes('cells.')) continue
      expect(classes).not.toContain('lg:row-start-')
      expect(classes).not.toContain('lg:col-start-')
    }
  })

  it('places the cells by column and row rather than by order', () => {
    expect(written.join(' ')).not.toContain('lg:order-')
  })

  it('takes the description’s cap from the one rule that decides it', () => {
    const prose = all.find(
      (element) => element.tagName.getText() === 'EventDescription',
    )
    expect(prose).toBeDefined()
    expect(attributeText(prose as Element, 'clip')).toBe('{clip}')
    const text = source.getText()
    for (const term of [
      'hasDescription: description !== null',
      'expanded: body.expanded',
      'fits: body.fits',
    ]) {
      expect(text).toContain(term)
    }
    const call = /descriptionClip\(\{[^}]*\}\)/.exec(text)?.[0]
    expect(call).toBeDefined()
    expect(call).toMatch(/(^|[^.\w])cover,/)
    expect(text).not.toContain('coverCanCap(')
  })

  it('reshapes the body for the cover cap alone, not for any cap', () => {
    const text = source.getText()
    expect(text).toContain("eventDetailCells(clip === 'cover')")
    expect(
      written.filter((c) => c === 'cells.narrow' || c === 'cells.media'),
    ).toHaveLength(2)
  })
})
