import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
  SRC,
  classNameOf,
  eachNode,
  isClassText,
  parse,
  resolvedClasses,
} from '#/test/source-scan'

// VEN-1032 follow-up: an event's own page prints its cover in colour.
//
// It did not. VEN-1030 washed every cover in the app to a high-key grey so
// that ink could sit on top of one, and the event page inherited that even
// though nothing is printed over the cover there — the largest photograph in
// the app, rendered as a grey. The cards keep the treatment at rest and
// reveal the photo on hover (event-card.test.tsx); here there is no at-rest
// state to keep, so the filter and the grain come off entirely.
//
// Source-reading, like route-saved.test.ts and route-landing.test.ts: this
// route's component sits behind a loader, a server fn and a suspending
// query, and what the claim is about is which classes reach one <img>. Read
// through the TypeScript parser rather than over the text, because the
// comment above that <img> explains this decision and names every class it
// is not — a text scan finds `grayscale` in the prose and fails (see
// #/test/source-scan).
const ROUTE = join(SRC, 'routes', 'events.$did.$rkey.tsx')

/** Every JSX element in a file, opening and self-closing alike. */
function elements(
  source: ts.SourceFile,
): Array<ts.JsxOpeningElement | ts.JsxSelfClosingElement> {
  const out: Array<ts.JsxOpeningElement | ts.JsxSelfClosingElement> = []
  eachNode(source, (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      out.push(node)
    }
  })
  return out
}

function attributeText(
  element: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  name: string,
): string | undefined {
  for (const attribute of element.attributes.properties) {
    if (ts.isJsxAttribute(attribute) && attribute.name.getText() === name) {
      return attribute.initializer?.getText()
    }
  }
  return undefined
}

describe("an event page's cover", () => {
  const source = parse(ROUTE)
  const images = elements(source).filter((e) => e.tagName.getText() === 'img')

  it('is the one image the page renders', () => {
    // Guards the scan below rather than the page: if the hero moved into a
    // component of its own, every assertion here would pass by finding
    // nothing. The cover really is the page's only image since VEN-1044
    // removed the locator map and its tile grid.
    expect(images).toHaveLength(1)
    expect(attributeText(images[0], 'src')).toBe('{cover.url}')
  })

  it('prints in colour, not in the cards’ riso grey', () => {
    const className = classNameOf(images[0])
    if (!className) throw new Error('the cover image has no className')
    const classes = resolvedClasses(source, className)
      .flatMap((text) => text.split(/\s+/))
      .filter(Boolean)

    // The utility a class applies, with any variant prefixes dropped —
    // `md:grayscale` and `group-hover:grayscale` are the same filter, and an
    // anchored match on the whole class reads neither of them as one. The
    // last `:` is the split because a variant can be arbitrary and hold its
    // own (`[&:is(.x)]:grayscale`).
    const utility = (c: string): string => c.slice(c.lastIndexOf(':') + 1)

    // A filter is a filter whichever one it is, so this names the family
    // rather than the two that were there: `grayscale contrast-110` shipped,
    // and `sepia`, `saturate-*` or a `hue-rotate` would be the same mistake
    // with a different word.
    expect(
      classes.filter((c) =>
        /^-?(?:grayscale|sepia|invert)(?:-|$)/.test(utility(c)),
      ),
      'a colour filter on the hero',
    ).toEqual([])
    expect(
      classes.filter((c) =>
        /^(?:contrast|saturate|hue-rotate|brightness)-/.test(utility(c)),
      ),
      'a tone filter on the hero',
    ).toEqual([])

    // And it still fills the column it is in, which is the part of the old
    // class list that was never about the treatment.
    expect(classes).toContain('w-full')
    expect(classes).toContain('object-cover')
  })

  it('reports the size it loaded at, and can be asked again', () => {
    // How a cover that declares no dimensions comes to carry the
    // description's cap at all (VEN-1065). The sidecar publishes an artist
    // image as a bare path, so the only place its size exists is the loaded
    // element — and with no `onLoad` the fallback silently keeps the fixed
    // cap for ever, which is a cap rather than a bug and so would go
    // unnoticed. What the measurement then *decides* is pure and tested in
    // display.test.ts (coverSizeOnLoad, coverWithLoadedSize); this is only
    // that the element is wired to it.
    expect(attributeText(images[0], 'onLoad')).toBe(
      '{(e) => onCoverSettled(e.currentTarget, body.coverIndex)}',
    )
    // Both the element and the index it is currently showing, because one
    // handler decides what a settled hero means for the chain — a size to
    // record, or a candidate to step past — and it must not read the index
    // off a later render than the load it is answering.
    //
    // And the ref, which is the other caller: a hero that finished loading
    // before hydration fired its event into a document with no listener on
    // it, for either outcome, so the element has to be readable on mount
    // too. That is also why the step down is addressed by index rather than
    // bumped — the two callers must not skip a candidate between them.
    expect(attributeText(images[0], 'ref')).toBe('{coverEl}')
    expect(attributeText(images[0], 'onError')).toBe(
      '{() => stepDownCover(body.coverIndex)}',
    )
  })

  it('has nothing printed over it', () => {
    // The grain was the other half of the treatment, and it is a sibling
    // layer rather than a class on the image — so the assertion above cannot
    // see it. This route had exactly one grain layer, over the hero; the page
    // has no other use for one.
    const printed: string[] = []
    eachNode(source, (node) => {
      if (!isClassText(node)) return
      if (node.text.includes('riso-grain')) printed.push(node.text)
    })
    expect(printed, 'a grain layer on the event page').toEqual([])
  })
})
