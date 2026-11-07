import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { SRC, eachNode, parse } from '#/test/source-scan'

// The in-feed follow control keeps focus while its write is in flight.
//
// It did not: the button carried `disabled={pending}`, and a disabled
// element is not focusable — so pressing Enter on it disabled the very
// button the keyboard viewer was standing on, the browser moved focus to
// <body>, and their place on the page was gone (the next Tab restarts at the
// top of the document).
//
// `aria-disabled` says the same thing to assistive tech without taking the
// element out of the tab order, and the handler's own `if (pending) return`
// is what actually stops a second write.
//
// Written against the discovery rail's FollowButton, which is the only
// in-feed follow left since VEN-1055 took the pill off the event card — the
// hazard first showed up on that pill, where the card's `:focus-visible`
// cover reveal snapped back to grey mid-action as well.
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

describe('the in-feed follow button', () => {
  const source = parse(FILE)
  const control = functionBody(source, 'FollowButton')
  const buttons: ts.JsxOpeningLikeElement[] = []
  eachNode(control, (node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText() === 'Button'
    ) {
      buttons.push(node)
    }
  })

  it('is the one button in the row', () => {
    // Guards the scan: a control that became a bare <button> or grew a
    // second one would leave the assertions below passing over nothing.
    expect(buttons).toHaveLength(1)
  })

  it('reports its in-flight write without leaving the tab order', () => {
    const names = attributeNames(buttons[0])
    expect(
      names,
      'disabled takes the button out of the tab order',
    ).not.toContain('disabled')
    expect(names).toContain('aria-disabled')
  })

  it('refuses a second write itself, since nothing else now does', () => {
    // The guard that `disabled` used to be. Without it, the button that only
    // *looks* disabled will happily fire a second toggle.
    expect(control.getText()).toContain('if (pending) return')
  })

  it('dims on the state it actually sets', () => {
    // `disabled:opacity-50` is a dead variant once the attribute is gone,
    // and a dead variant reads as a styled state that simply never renders.
    // The lookbehind matters: `aria-disabled:opacity-50` contains the bare
    // variant as a substring, so a plain `not.toContain` fails on the very
    // class this wants.
    expect(control.getText()).not.toMatch(/(?<!aria-)disabled:opacity-/)
    expect(control.getText()).toContain('aria-disabled:opacity-')
  })
})
