import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { SRC, eachNode, parse } from '#/test/source-scan'

// The card's FOLLOW pill keeps focus while its write is in flight.
//
// It did not: the button carried `disabled={pending}`, and a disabled
// element is not focusable — so pressing Enter on the pill disabled the very
// button the keyboard viewer was standing on, the browser moved focus to
// <body>, and their place in the feed was gone (the next Tab restarts at the
// top of the document). VEN-1032 made that worse than untidy: the card's
// cover reveal runs off `:focus-visible`, so the photo also snapped back to
// grey halfway through the action that was supposed to be happening.
//
// `aria-disabled` says the same thing to assistive tech without taking the
// element out of the tab order, and the handler's own `if (pending) return`
// is what actually stops a second write.
//
// A source guard because this is about an attribute that is only ever
// present mid-flight: `pending` is false in every static render, so neither
// `disabled` nor `aria-disabled` appears in the markup at rest and there is
// nothing for a render test to read. No DOM here to drive the other way —
// the suite runs in node.
const FILE = join(SRC, 'components', 'venue-actions.tsx')

/** The body of a top-level `function <name>(…)` declaration. */
function functionBody(source: ts.SourceFile, name: string): ts.Node {
  for (const statement of source.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name?.text === name &&
      statement.body
    ) {
      return statement.body
    }
  }
  throw new Error(`no function ${name} in ${FILE}`)
}

function attributeNames(element: ts.JsxOpeningLikeElement): string[] {
  return element.attributes.properties
    .filter((p): p is ts.JsxAttribute => ts.isJsxAttribute(p))
    .map((p) => p.name.getText())
}

describe('the card follow pill', () => {
  const source = parse(FILE)
  const pill = functionBody(source, 'FollowPill')
  const buttons: ts.JsxOpeningLikeElement[] = []
  eachNode(pill, (node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText() === 'button'
    ) {
      buttons.push(node)
    }
  })

  it('is the one button on the card', () => {
    // Guards the scan: a pill that became a <Button> or grew a second
    // control would leave the assertion below passing over nothing.
    expect(buttons).toHaveLength(1)
  })

  it('reports its in-flight write without leaving the tab order', () => {
    const names = attributeNames(buttons[0])
    expect(names, 'disabled takes the pill out of the tab order').not.toContain(
      'disabled',
    )
    expect(names).toContain('aria-disabled')
  })

  it('refuses a second write itself, since nothing else now does', () => {
    // The guard that `disabled` used to be. Without it, the pill that only
    // *looks* disabled will happily fire a second toggle.
    expect(pill.getText()).toContain('if (pending) return')
  })

  it('dims on the state it actually sets', () => {
    // `disabled:opacity-50` is a dead variant once the attribute is gone,
    // and a dead variant reads as a styled state that simply never renders.
    // The lookbehind matters: `aria-disabled:opacity-50` contains the bare
    // variant as a substring, so a plain `not.toContain` fails on the very
    // class this wants.
    expect(pill.getText()).not.toMatch(/(?<!aria-)disabled:opacity-/)
    expect(pill.getText()).toContain('aria-disabled:opacity-')
  })
})
