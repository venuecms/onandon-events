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

// The hazard: user content has no break opportunity of its own.
// `whitespace-pre-wrap` with the default `overflow-wrap: normal` cannot break a
// long token, and one record's 132-character run of markdown link syntax took a
// 390px document to 451px, dragging the fixed bottom bar out with it. Layout
// cannot be measured without a browser, but the classes that cause it can be.
// Read through the TypeScript parser rather than by scanning the source, which
// earlier revisions of this file got wrong in five different ways.

// The shared class constants this suite's resolution has to be lent: they are
// imported, so a one-file walk cannot see their values.
const SHARED_CLASSES = new Map([
  ['EXTERNAL_LINK_CLASS', EXTERNAL_LINK_CLASS],
  ['NAME_LINK_CLASS', NAME_LINK_CLASS],
  ['TAG_CHIP_LG_CLASS', TAG_CHIP_LG_CLASS],
])

// Deliberately NOT `break-words`: `overflow-wrap: break-word` stops the visual
// overflow but leaves min-content as wide as the longest token, so in a
// row-flex or an `auto` track the box still grows. `wrap-anywhere` and
// `break-all` both shrink min-content. Unprefixed, too: `sm:wrap-anywhere`
// would satisfy a `\b`-bounded pattern while leaving the 390px phone this suite
// is about exactly as it was.
const WRAPS = /(?:^|\s)(?:wrap-anywhere|break-all)(?:\s|$)/

/**
 * Any enclosing element will do, not just the one rendering the text:
 * `overflow-wrap` is inherited, so hoisting the wrap to a container really does
 * wrap it. A wrap written in a conditional branch counts here even though it
 * only applies when that branch is taken; no site does that today.
 */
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
        // Template parts too: a class in a TemplateHead is skipped by a
        // literal-only filter entirely — not counted, not required to wrap.
        if (
          !isClassText(node) ||
          !node.text.split(/\s+/).includes('whitespace-pre-wrap')
        ) {
          return
        }
        found += 1
        // The literal itself first, so a class constant in a `.ts` module is
        // judged on its own contents.
        if (WRAPS.test(node.text)) return
        if (!wraps(source, node)) offenders.push(describeNode(path, node))
      })
    }
    expect(found, 'no pre-wrapped text in src').toBeGreaterThan(0)
    expect(offenders).toEqual([])
  })

  it('every element rendering unbounded user text can break it', () => {
    // Named sites rather than a rule, because "is this user text" is not
    // readable from a class name. Each renders a record or profile value with
    // nothing else bounding its width, and a URL or a handle is a single token
    // to the breaker.
    const sites: ReadonlyArray<[string, string]> = [
      // Bare URLs: the links section falls back to the uri when the record
      // names no title, and a hostname may run to 253 characters.
      ['routes/events.$did.$rkey.tsx', 'u.name ?? u.uri'],
      ['routes/venues.$did.tsx', 'siteLabel(link)'],
      // Titles, at display type, and the handle under them.
      ['routes/events.$did.$rkey.tsx', 'event.name'],
      ['routes/venues.$did.tsx', 'title'],
      ['routes/venues.$did.tsx', 'profile.handle'],
      // The location the record names, or the sidecar's venue where it names
      // none. Rendered by MapPlaceLink, which also prints the plain-text
      // version — so the site is the component, not the route that hands it the
      // value.
      ['components/map-link.tsx', 'name'],
      // Both halves of the "Event listed by … via …" credit. The wrap is
      // hoisted to the sentence around them, which is also what lets the line
      // break between words.
      ['components/publisher-credit.tsx', 'venue.name'],
      ['components/publisher-credit.tsx', 'venue.account'],
      // The bottom column's account title, in both places it is printed. The
      // component hoists each to a name so there is still one node to register.
      ['routes/events.$did.$rkey.tsx', 'heading'],
      ['routes/events.$did.$rkey.tsx', 'allEventsLabel'],
      // The address block straight out of the record: the place name in bold
      // and the rows under it.
      ['routes/events.$did.$rkey.tsx', 'line.name'],
      ['routes/events.$did.$rkey.tsx', 'row'],
      // The record's status verbatim when it is written without a `#` — no
      // allowlist, no cap.
      ['routes/events.$did.$rkey.tsx', 'statusNote'],
      // Free-form tags and artist names. These are flex items, so an
      // unbreakable token is also their automatic minimum width.
      ['components/event-chrome.tsx', 'tag'],
      ['components/event-chrome.tsx', 'name'],
      ['routes/events.$did.$rkey.tsx', 'a.name'],
      // The activity feed: someone's own words, their name, and the event they
      // acted on.
      ['components/activity-feed.tsx', 'item.entry.text'],
      ['components/activity-feed.tsx', 'phrase'],
      ['components/activity-feed.tsx', 'event.name'],
      ['components/activity-feed.tsx', 'venue'],
      // The geo filter's city, straight off the URL with no length cap. The
      // component hoists it to `geoSummary` so there is still one node to name.
      ['components/event-filters.tsx', 'geoSummary'],
      // The compose dialog's chips, which are whatever the author typed —
      // uncapped by anything but the field's maxLength, and flex items.
      ['components/add-event-dialog.tsx', 'tag'],
      // The geocoder's own answers: the candidates it offers, and the pinned
      // line under the field once one is picked. A formatted address is
      // comma-separated and so breakable in principle, but it is third-party
      // text in a modal that is already at the viewport's width.
      ['components/add-event-dialog.tsx', 'place.label'],
      ['components/add-event-dialog.tsx', 'pinned'],
      // The onboarding surfaces, which read the same uncapped values.
      ['routes/welcome.tsx', 'option.value'],
      // Same again for the welcome screen's "Starting around …".
      ['routes/welcome.tsx', 'startingAround'],
    ]
    const offenders: string[] = []
    const stale: string[] = []
    for (const [file, expression] of sites) {
      const path = join(SRC, file)
      const source = parse(path)
      let found = 0
      eachNode(source, (node) => {
        // Children position only: the same identifier in an attribute (a
        // `key={label}`, a `title={venue}`) renders no text of its own.
        if (!ts.isJsxExpression(node) || !ts.isJsxElement(node.parent)) return
        if (node.expression?.getText() !== expression) return
        found += 1
        if (!wraps(source, node)) offenders.push(describeNode(path, node))
      })
      // Collected, not asserted here: throwing inside the loop would stop at
      // the first renamed site and never report the rest.
      if (found === 0) stale.push(`${file}: {${expression}}`)
    }
    // One assertion, not two: a failing `expect` ends the test, and the rename
    // and the missing wrap usually arrive together.
    expect({
      // Sites that render nothing: moved or renamed, so they have stopped
      // checking anything.
      stale,
      // Sites whose text cannot break.
      offenders,
    }).toEqual({ stale: [], offenders: [] })
  })

  it('the shared external-link class breaks long URLs', () => {
    expect(EXTERNAL_LINK_CLASS).toMatch(WRAPS)
  })

  it('the shared name-link class breaks a name written as one token', () => {
    // Both its callers render a value straight off a record, and both are flex
    // items. Held here because the sites above resolve this constant through
    // SHARED_CLASSES rather than reading its declaration.
    expect(NAME_LINK_CLASS).toMatch(WRAPS)
  })

  it('both routes take the external-link class from one place', () => {
    // Re-spelling it would drop the wrap again in whichever copy drifted — the
    // two were byte-identical before this was extracted.
    for (const file of [
      'routes/events.$did.$rkey.tsx',
      'routes/venues.$did.tsx',
    ]) {
      const source = readFileSync(join(SRC, file), 'utf8')
      expect(source, file).toContain('EXTERNAL_LINK_CLASS')
      // The discriminating part of it — `underline-offset-4` alone also belongs
      // to the venue-name links, which are not bare URLs.
      expect(source, file).not.toContain('decoration-foreground/30')
    }
  })

  it('the shell clips its own horizontal overflow as a backstop', () => {
    // The guard of last resort. It belongs on <main>, NOT the root element:
    // measured at 390px, an `overflow-x` there kills the sticky header. `clip`
    // rather than `hidden`, so no scroll container is created.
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

    // The root element only, deliberately not `body` — styles.css carries a
    // documented `body { overflow-x: hidden }`, which measurably holds the
    // header at 0 where the same rule on `html` leaves it at -600px. Per rule,
    // and both spellings. Comments stripped first: the selector capture is
    // "everything since the last `}`", so a comment naming `html` would be read
    // as part of a selector.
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
    // The distinction this suite turns on, kept executable: break-word stops
    // the paint from overflowing but still reports the longest token as the
    // box's minimum width, so an intrinsically-sized ancestor grows anyway.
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
    // The icon before the URL is the trap a hand-rolled scan fell into: the
    // anchor is the owning element, not the self-closing sibling nearest the
    // text.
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

    // An ancestor's wrap does apply: `overflow-wrap` is inherited, so hoisting
    // it to the container really wraps the text and must not be reported as
    // missing.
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
    // A class list is not a source of identifiers: `rounded-sm px-2` must not
    // resolve some unrelated `sm` or `px` declaration.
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
    // All three broke the hand-rolled scanner this replaced; `return <p>` in
    // particular read as a TS generic.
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
    // The parser's own backstop: a file it cannot read would quietly contribute
    // no nodes, and every guard above would pass it.
    const broken: string[] = []
    for (const path of sourceFiles()) {
      const source = parse(path)
      // `parseDiagnostics` is where createSourceFile records syntax errors, and
      // it is not on the public type — a narrow cast rather than a suppression.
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
