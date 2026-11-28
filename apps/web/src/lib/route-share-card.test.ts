import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { SRC, eachNode, parse } from '#/test/source-scan'

// Both routes sit behind a loader, a server fn and a suspending query, so the
// wiring is read through the TypeScript parser like route-event-cover.test.ts
// does. The claim is single-source: the card comes from `head`, where
// HeadContent dedupes it, and a `<title>` rendered in the shell as well would
// be a second one in the document.

const ROOT = join(SRC, 'routes', '__root.tsx')
const EVENT = join(SRC, 'routes', 'events.$did.$rkey.tsx')

/** The text of a route option, e.g. the whole `head: (…) => …`. */
function option(path: string, name: string): string | undefined {
  const source = parse(path)
  let out: string | undefined
  eachNode(source, (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name
    ) {
      out ??= node.getText(source)
    }
  })
  return out
}

function tagNames(path: string): string[] {
  const source = parse(path)
  const out: string[] = []
  eachNode(source, (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      out.push(node.tagName.getText(source))
    }
  })
  return out
}

describe('the site card', () => {
  it('is built in the root route’s head', () => {
    expect(option(ROOT, 'head')).toContain('shareCardTags(siteShareCard(')
  })

  it('is the only place the shell writes document meta', () => {
    const tags = tagNames(ROOT)
    expect(tags).toContain('HeadContent')
    expect(tags).not.toContain('title')
    expect(tags).not.toContain('meta')
  })
})

describe('an event’s card', () => {
  const head = option(EVENT, 'head')

  it('is built in the event route’s head', () => {
    expect(head).toContain('shareCardTags(eventShareCard(')
  })

  it('reads the event the loader primed', () => {
    expect(head).toContain('eventDetailQuery(')
    expect(head).toContain('getQueryData(')
  })
})
