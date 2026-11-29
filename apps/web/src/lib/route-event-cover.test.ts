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

const ROUTE = join(SRC, 'routes', 'events.$did.$rkey.tsx')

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
    expect(images).toHaveLength(1)
    expect(attributeText(images[0], 'src')).toBe('{cover.url}')
  })

  it('prints in colour, not in the cards’ riso grey', () => {
    const className = classNameOf(images[0])
    if (!className) throw new Error('the cover image has no className')
    const classes = resolvedClasses(source, className)
      .flatMap((text) => text.split(/\s+/))
      .filter(Boolean)

    // Variant prefixes dropped; the last `:` because an arbitrary variant holds its own.
    const utility = (c: string): string => c.slice(c.lastIndexOf(':') + 1)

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

    expect(classes).toContain('w-full')
    expect(classes).toContain('object-cover')
  })

  it('reports the size it loaded at, and can be asked again', () => {
    expect(attributeText(images[0], 'onLoad')).toBe(
      '{(e) => onCoverSettled(e.currentTarget, body.coverIndex)}',
    )
    expect(attributeText(images[0], 'ref')).toBe('{coverEl}')
    expect(attributeText(images[0], 'onError')).toBe(
      '{() => stepDownCover(body.coverIndex)}',
    )
  })

  it('has nothing printed over it', () => {
    const printed: string[] = []
    eachNode(source, (node) => {
      if (!isClassText(node)) return
      if (node.text.includes('riso-grain')) printed.push(node.text)
    })
    expect(printed, 'a grain layer on the event page').toEqual([])
  })
})
