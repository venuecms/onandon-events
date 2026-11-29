import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
  EXTERNAL_LINK_CLASS,
  NAME_LINK_CLASS,
  TAG_CHIP_LG_CLASS,
} from '#/lib/display'
import {
  SRC,
  classNameOf,
  eachNode,
  enclosingElements,
  isClassText,
  owningElement,
  parse,
  parseText,
  resolvedClasses,
  sourceFiles,
  stringsIn,
} from '#/test/source-scan'

// User content has no break opportunity of its own: one long token took a
// 390px document to 451px, dragging the fixed bottom bar with it.

// Imported, so a one-file walk can't see their values.
const SHARED_CLASSES = new Map([
  ['EXTERNAL_LINK_CLASS', EXTERNAL_LINK_CLASS],
  ['NAME_LINK_CLASS', NAME_LINK_CLASS],
  ['TAG_CHIP_LG_CLASS', TAG_CHIP_LG_CLASS],
])

// Not `break-words`: it leaves min-content as wide as the longest token.
// Unprefixed, because the phone is the width at risk.
const WRAPS = /(?:^|\s)(?:wrap-anywhere|break-all)(?:\s|$)/

/** Any ancestor counts: `overflow-wrap` is inherited. */
function wraps(source: ts.SourceFile, node: ts.Node): boolean {
  return enclosingElements(node).some((element) => {
    const className = classNameOf(element)
    return (
      !!className &&
      resolvedClasses(source, className, SHARED_CLASSES).some((value) =>
        WRAPS.test(value),
      )
    )
  })
}

function describeNode(path: string, node: ts.Node): string {
  const element = owningElement(node)
  const text = (element ?? node).getText().replace(/\s+/g, ' ')
  return `${relative(SRC, path)}: ${text.slice(0, 100)}`
}

describe('no user text can push the page wider than the viewport', () => {
  it('every pre-wrapped block can break a long token', () => {
    const offenders: string[] = []
    let found = 0
    for (const path of sourceFiles()) {
      const source = parse(path)
      eachNode(source, (node) => {
        if (
          !isClassText(node) ||
          !node.text.split(/\s+/).includes('whitespace-pre-wrap')
        ) {
          return
        }
        found += 1
        if (WRAPS.test(node.text)) return
        if (!wraps(source, node)) offenders.push(describeNode(path, node))
      })
    }
    expect(found, 'no pre-wrapped text in src').toBeGreaterThan(0)
    expect(offenders).toEqual([])
  })

  it('every element rendering unbounded user text can break it', () => {
    // Named sites: "is this user text" isn't readable from a class name.
    const sites: ReadonlyArray<[string, string]> = [
      // Bare URLs
      ['routes/events.$did.$rkey.tsx', 'u.name ?? u.uri'],
      ['routes/venues.$did.tsx', 'siteLabel(link)'],
      // Titles, at display type, and the handle under them.
      ['routes/events.$did.$rkey.tsx', 'event.name'],
      ['routes/venues.$did.tsx', 'title'],
      ['routes/venues.$did.tsx', 'profile.handle'],
      // The record's location, rendered by MapPlaceLink
      ['components/map-link.tsx', 'name'],
      // The publisher credit; the wrap is hoisted to the sentence
      ['components/publisher-credit.tsx', 'venue.name'],
      ['components/publisher-credit.tsx', 'venue.account'],
      // The bottom column's account title, in both places
      ['routes/events.$did.$rkey.tsx', 'heading'],
      ['routes/events.$did.$rkey.tsx', 'allEventsLabel'],
      // The record's address block
      ['routes/events.$did.$rkey.tsx', 'line.name'],
      ['routes/events.$did.$rkey.tsx', 'row'],
      // The record's status, verbatim
      ['routes/events.$did.$rkey.tsx', 'statusNote'],
      // Free-form tags and artist names (flex items)
      ['components/event-chrome.tsx', 'tag'],
      ['components/event-chrome.tsx', 'name'],
      ['routes/events.$did.$rkey.tsx', 'a.name'],
      // The activity feed
      ['components/activity-feed.tsx', 'item.entry.text'],
      ['components/activity-feed.tsx', 'phrase'],
      ['components/activity-feed.tsx', 'event.name'],
      ['components/activity-feed.tsx', 'venue'],
      // The geo filter's city, uncapped off the URL
      ['components/event-filters.tsx', 'geoSummary'],
      // The compose dialog's chips
      ['components/add-event-dialog.tsx', 'tag'],
      // The geocoder's candidates and the pinned address
      ['components/add-event-dialog.tsx', 'place.label'],
      ['components/add-event-dialog.tsx', 'pinned'],
      // Onboarding
      ['routes/welcome.tsx', 'option.value'],
      ['routes/welcome.tsx', 'startingAround'],
    ]
    const offenders: string[] = []
    const stale: string[] = []
    for (const [file, expression] of sites) {
      const path = join(SRC, file)
      const source = parse(path)
      let found = 0
      eachNode(source, (node) => {
        // Children only: the same identifier in an attribute renders no text.
        if (!ts.isJsxExpression(node) || !ts.isJsxElement(node.parent)) return
        if (node.expression?.getText() !== expression) return
        found += 1
        if (!wraps(source, node)) offenders.push(describeNode(path, node))
      })
      if (found === 0) stale.push(`${file}: {${expression}}`)
    }
    expect({
      stale,
      offenders,
    }).toEqual({ stale: [], offenders: [] })
  })

  it('the shared external-link class breaks long URLs', () => {
    expect(EXTERNAL_LINK_CLASS).toMatch(WRAPS)
  })

  it('the shared name-link class breaks a name written as one token', () => {
    expect(NAME_LINK_CLASS).toMatch(WRAPS)
  })

  it('both routes take the external-link class from one place', () => {
    for (const file of [
      'routes/events.$did.$rkey.tsx',
      'routes/venues.$did.tsx',
    ]) {
      const source = readFileSync(join(SRC, file), 'utf8')
      expect(source, file).toContain('EXTERNAL_LINK_CLASS')
      // `underline-offset-4` alone is also on the venue-name links.
      expect(source, file).not.toContain('decoration-foreground/30')
    }
  })

  it('the shell clips its own horizontal overflow as a backstop', () => {
    // On <main>, not the root element, where `overflow-x` kills the sticky
    // header. `clip`, so no scroll container is created.
    const root = parse(join(SRC, 'routes/__root.tsx'))
    const classes: string[] = []
    eachNode(root, (node) => {
      if (!ts.isJsxOpeningElement(node) || node.tagName.getText() !== 'main')
        return
      const className = classNameOf(node)
      if (className) classes.push(...stringsIn(className))
    })
    expect(classes.join(' '), 'no <main> in the shell').toContain(
      'overflow-x-clip',
    )

    // Comments stripped first: the selector capture is everything since the last
    // `}`, so a comment naming `html` would read as a selector.
    const styles = readFileSync(join(SRC, 'styles.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    )
    const rootRules = [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(
      ([, selector, body]) =>
        /(^|[\s,])(?:html|:root)([\s,:]|$)/.test(selector) &&
        /(^|[\s;])overflow(?:-x)?\s*:/.test(body),
    )
    expect(rootRules.map(([, selector]) => selector.trim())).toEqual([])
  })

  it('does not accept a wrap that leaves min-content wide', () => {
    expect('whitespace-pre-wrap break-words').not.toMatch(WRAPS)
    expect('whitespace-pre-wrap wrap-break-word').not.toMatch(WRAPS)
    expect('whitespace-pre-wrap wrap-anywhere').toMatch(WRAPS)
    expect('break-all text-xs').toMatch(WRAPS)
  })

  it('does not accept a wrap that only applies above the phone', () => {
    expect('text-sm sm:wrap-anywhere').not.toMatch(WRAPS)
    expect('text-sm lg:break-all').not.toMatch(WRAPS)
    expect('text-sm wrap-anywhere').toMatch(WRAPS)
    expect('wrap-anywhere text-sm').toMatch(WRAPS)
  })

  it('reads the element that renders the text, not a sibling', () => {
    const sibling = parseText(
      [
        'const El = () => (',
        '  <div className="text-base">',
        '    <a className="text-sm" href={h}>',
        '      <Icon className="size-4 shrink-0 break-all" aria-hidden />',
        '      {u.name ?? u.uri}',
        '    </a>',
        '  </div>',
        ')',
      ].join('\n'),
    )
    const texts: string[] = []
    eachNode(sibling, (node) => {
      if (ts.isJsxExpression(node) && ts.isJsxElement(node.parent)) {
        texts.push(owningElement(node)?.tagName.getText() ?? '?')
        expect(wraps(sibling, node)).toBe(false)
      }
    })
    expect(texts).toEqual(['a'])

    const ancestor = parseText(
      [
        'const El = () => (',
        '  <div className="wrap-anywhere">',
        '    <a className="text-sm" href={h}>{u.name ?? u.uri}</a>',
        '  </div>',
        ')',
      ].join('\n'),
    )
    eachNode(ancestor, (node) => {
      if (ts.isJsxExpression(node) && ts.isJsxElement(node.parent)) {
        expect(wraps(ancestor, node)).toBe(true)
      }
    })
  })

  it('sees a class written in a template literal', () => {
    const source = parseText(
      'const El = () => <p className={`whitespace-pre-wrap ${extra}`}>{d}</p>',
    )
    const parts: string[] = []
    eachNode(source, (node) => {
      if (isClassText(node) && node.text.includes('whitespace-pre-wrap')) {
        parts.push(ts.SyntaxKind[node.kind])
      }
    })
    expect(parts).toEqual(['TemplateHead'])
  })

  it('follows a class held in a constant, but only if it wraps', () => {
    const module = (chip: string) =>
      [
        `const chip = '${chip}'`,
        'const El = () => <span className={cn(chip, "transition")}>{a.name}</span>',
      ].join('\n')
    const find = (source: ts.SourceFile) => {
      let result: boolean | undefined
      eachNode(source, (node) => {
        if (ts.isJsxExpression(node) && ts.isJsxElement(node.parent)) {
          result = wraps(source, node)
        }
      })
      return result
    }
    expect(find(parseText(module('rounded-sm px-2 wrap-anywhere')))).toBe(true)
    expect(find(parseText(module('rounded-sm px-2')))).toBe(false)
    expect(
      find(
        parseText(
          [
            "const sm = 'wrap-anywhere'",
            "const chip = 'rounded-sm px-2'",
            'const El = () => <span className={cn(chip)}>{a.name}</span>',
          ].join('\n'),
        ),
      ),
    ).toBe(false)
  })

  it('is not fooled by a type argument, a fragment, or a comment', () => {
    const source = parseText(
      [
        'const El = () => {',
        '  const [v] = useState<string | null>(null)',
        '  const seen = new Map<string, Marker>()',
        '  return (',
        '    <>',
        '      {/* why <main> clips: see VEN-990 */}',
        "      {/* an apostrophe, the page's own, must not open a string */}",
        '      <p className="whitespace-pre-wrap wrap-anywhere">{v}</p>',
        '      <img',
        '        src={u}',
        "        // The hero is the page's LCP element — load it eagerly.",
        '        fetchPriority="high"',
        '      />',
        '    </>',
        '  )',
        '}',
      ].join('\n'),
    )
    const found: string[] = []
    eachNode(source, (node) => {
      if (
        (ts.isStringLiteral(node) ||
          ts.isNoSubstitutionTemplateLiteral(node)) &&
        node.text.includes('whitespace-pre-wrap')
      ) {
        found.push(owningElement(node)?.tagName.getText() ?? '?')
        expect(WRAPS.test(node.text) || wraps(source, node)).toBe(true)
      }
    })
    expect(found).toEqual(['p'])
  })

  it('parses every scanned file without a syntax error', () => {
    const broken: string[] = []
    for (const path of sourceFiles()) {
      const source = parse(path)
      // `parseDiagnostics` is not on the public type.
      const { parseDiagnostics = [] } = source as ts.SourceFile & {
        parseDiagnostics?: ts.Diagnostic[]
      }
      if (parseDiagnostics.length > 0) {
        broken.push(
          `${relative(SRC, path)}: ${ts.flattenDiagnosticMessageText(
            parseDiagnostics[0].messageText,
            ' ',
          )}`,
        )
      }
    }
    expect(broken).toEqual([])
  })
})
