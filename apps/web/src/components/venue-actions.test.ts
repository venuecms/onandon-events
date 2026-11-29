import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { SRC, eachNode, parse } from '#/test/source-scan'

const FILE = join(SRC, 'components', 'venue-actions.tsx')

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
    expect(control.getText()).toContain('if (pending) return')
  })

  it('dims on the state it actually sets', () => {
    expect(control.getText()).not.toMatch(/(?<!aria-)disabled:opacity-/)
    expect(control.getText()).toContain('aria-disabled:opacity-')
  })
})
