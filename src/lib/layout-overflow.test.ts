import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { EXTERNAL_LINK_CLASS, TAG_PILL_CLASS } from '#/lib/display'

// VEN-990 follow-up: on a phone the bottom tab bar sat a little wider than the
// screen, so the whole page scrolled sideways by ~60px. The bar was innocent —
// it is `fixed inset-x-0`, which resolves against the initial containing
// block, and a mobile engine grows that block to cover whatever the document
// can scroll. One event description did the growing: `whitespace-pre-wrap`
// with the default `overflow-wrap: normal` cannot break a long token, and a
// real record held a 132-character run of markdown link syntax
// (`here**](https://chuffed.org/…)[**.**](https://www.helpfundgaza.com/…)`).
// Measured on production at a 390px viewport: the paragraph wanted 435px in a
// 358px box, which took the document to 451px and dragged the fixed bar out
// with it.
//
// So the invariants worth holding are about the *text*, which is where any
// recurrence will come from: user content has no break opportunity of its own.
// Layout cannot be measured without a browser, but the classes that cause it
// can be — and this is the regression that would otherwise come back silently
// from a new record.
//
// Read through the TypeScript parser rather than by scanning the source.
// Earlier revisions of this file hand-rolled that, and it went wrong in five
// different ways review had to catch: a `//` comment inside a tag whose
// apostrophe opened a string and swallowed the rest of the component, a
// fragment's `</>` popping someone else's element, `useState<string | null>`
// read as an element, a `className` regex that ran past the attribute into
// the next one, and `return <Tag>` mistaken for a type argument. None of
// those failure modes exist here: `className` is an attribute node, a type
// argument is not a JSX node at all, and comments are the parser's problem.
const SRC = resolve(__dirname, '..')

// Deliberately NOT `break-words`/`wrap-break-word`. `overflow-wrap:
// break-word` stops the visual overflow but leaves min-content as wide as the
// longest token, so in a row-flex or an `auto` grid track the box still grows
// and the page goes with it — the very thing this suite exists to catch, and
// the reason EXTERNAL_LINK_CLASS documents the same choice. `wrap-anywhere`
// (overflow-wrap: anywhere) and `break-all` (word-break) both shrink
// min-content, and read the same as break-word in prose.
//
// Unprefixed, too: `sm:wrap-anywhere` would satisfy a `\b`-bounded pattern
// while leaving the 390px phone this suite is about exactly as it was.
const WRAPS = /(?:^|\s)(?:wrap-anywhere|break-all)(?:\s|$)/

/** Every `.ts`/`.tsx` under src, minus the test files. */
function sourceFiles(): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
        out.push(path)
    }
  }
  walk(SRC)
  return out
}

function parse(path: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    // By extension, not TSX for everything: in TSX a `<T>` is the start of an
    // element, so a plain `.ts` module's generic (`identity<T>(…)` in
    // lib/db/client.ts) fails to parse — and a file that fails to parse
    // contributes no nodes, which would let every guard below pass it. The
    // last test holds that line.
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
}

function parseText(text: string): ts.SourceFile {
  return ts.createSourceFile(
    'fixture.tsx',
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  )
}

function eachNode(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node)
  node.forEachChild((child) => eachNode(child, visit))
}

/** Any node that can hold class text, including a template's fixed parts. */
function isClassText(
  node: ts.Node,
): node is
  | ts.StringLiteral
  | ts.NoSubstitutionTemplateLiteral
  | ts.TemplateHead
  | ts.TemplateMiddle
  | ts.TemplateTail {
  return (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node)
  )
}

/** Every string in an expression — `cn('a', cond && 'b')` gives both. */
function stringsIn(node: ts.Node): string[] {
  const out: string[] = []
  eachNode(node, (child) => {
    if (ts.isStringLiteral(child) || ts.isNoSubstitutionTemplateLiteral(child))
      out.push(child.text)
    else if (ts.isTemplateExpression(child)) {
      out.push(
        child.head.text,
        ...child.templateSpans.map((s) => s.literal.text),
      )
    }
  })
  return out
}

/**
 * The classes an expression resolves to, following identifiers to their
 * declaration in the same file — `className={chip}` and
 * `className={cn(chip, 'transition')}` both reach the `const chip = '…'` a
 * few lines up, so a wrap living there is not reported as missing.
 */
function resolvedClasses(source: ts.SourceFile, node: ts.Node): string[] {
  const out = stringsIn(node)
  const names = new Set<string>()
  eachNode(node, (child) => {
    if (ts.isIdentifier(child)) names.add(child.text)
  })
  for (const name of names) {
    // The shared constants are imported, so this file cannot see their
    // values — their own tests hold the wrap for them.
    if (name === 'EXTERNAL_LINK_CLASS') {
      out.push(EXTERNAL_LINK_CLASS)
      continue
    }
    if (name === 'TAG_PILL_CLASS') {
      out.push(TAG_PILL_CLASS)
      continue
    }
    const declarations: ts.VariableDeclaration[] = []
    eachNode(source, (child) => {
      if (
        ts.isVariableDeclaration(child) &&
        ts.isIdentifier(child.name) &&
        child.name.text === name &&
        child.initializer
      ) {
        declarations.push(child)
      }
    })
    // One unambiguous declaration, and one that is class text rather than a
    // structure holding several. Two same-named `const chip`s in a file, or a
    // `const styles = { plain, wrapped }` map, would otherwise lend a wrap
    // from the wrong value and pass an unwrapped site.
    const [declaration] = declarations
    if (declarations.length !== 1 || !declaration.initializer) continue
    if (
      !isClassText(declaration.initializer) &&
      !ts.isTemplateExpression(declaration.initializer) &&
      !ts.isCallExpression(declaration.initializer)
    ) {
      continue
    }
    out.push(...stringsIn(declaration.initializer))
  }
  return out
}

/** The `className` attribute of a JSX element, as an expression node. */
function classNameOf(
  element: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
): ts.Node | undefined {
  for (const attribute of element.attributes.properties) {
    if (
      ts.isJsxAttribute(attribute) &&
      attribute.name.getText() === 'className'
    ) {
      const value = attribute.initializer
      if (!value) return undefined
      return ts.isJsxExpression(value) ? (value.expression ?? value) : value
    }
  }
  return undefined
}

type Element = ts.JsxOpeningElement | ts.JsxSelfClosingElement

/**
 * The elements enclosing `node`, innermost first — the one that renders it,
 * then its ancestors.
 */
function enclosingElements(node: ts.Node): Element[] {
  const out: Element[] = []
  // `parent` is declared non-nullable, but the SourceFile at the top of the
  // walk has none.
  const parentOf = (n: ts.Node): ts.Node | undefined => n.parent
  let current = parentOf(node)
  while (current) {
    const element = ts.isJsxElement(current)
      ? current.openingElement
      : ts.isJsxOpeningElement(current) || ts.isJsxSelfClosingElement(current)
        ? current
        : undefined
    // A node inside an opening tag reaches that tag and then its JsxElement,
    // which names the same element — count it once.
    if (element && out.at(-1) !== element) out.push(element)
    current = parentOf(current)
  }
  return out
}

function owningElement(node: ts.Node): Element | undefined {
  return enclosingElements(node)[0]
}

/**
 * Whether the text at `node` can break.
 *
 * Any enclosing element will do, not just the one rendering it: `overflow-wrap`
 * is an inherited property, so hoisting the wrap to a container — the
 * idiomatic fix when several children need it — really does wrap the text, and
 * reporting those children as offenders would be a false failure.
 *
 * Known limitation: a wrap written in a conditional branch
 * (`cn(active && 'wrap-anywhere')`) counts here, though it only applies when
 * that branch is taken. No site does that today; if one appears, this is the
 * place to tighten.
 */
function wraps(source: ts.SourceFile, node: ts.Node): boolean {
  return enclosingElements(node).some((element) => {
    const className = classNameOf(element)
    return (
      !!className &&
      resolvedClasses(source, className).some((value) => WRAPS.test(value))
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
        // Template parts too: `` className={`whitespace-pre-wrap ${x}`} ``
        // puts the class in a TemplateHead, which a literal-only filter skips
        // entirely — not counted, not required to wrap.
        if (
          !isClassText(node) ||
          !node.text.split(/\s+/).includes('whitespace-pre-wrap')
        ) {
          return
        }
        found += 1
        // The literal itself first, so a class constant in a `.ts` module —
        // with no JSX element to own it — is judged on its own contents.
        if (WRAPS.test(node.text)) return
        if (!wraps(source, node)) offenders.push(describeNode(path, node))
      })
    }
    expect(found, 'no pre-wrapped text in src').toBeGreaterThan(0)
    expect(offenders).toEqual([])
  })

  it('every element rendering unbounded user text can break it', () => {
    // Named sites rather than a rule, because "is this user text" is not
    // readable from a class name. Each renders a value out of a record or a
    // profile with nothing else bounding its width — unlike the event cards,
    // whose `line-clamp-*` brings its own `overflow: hidden`.
    //
    // A URL or a handle is a single token to the line breaker; so is a
    // display name or an event title someone wrote without spaces.
    const sites: ReadonlyArray<[string, string]> = [
      // Bare URLs: the links section falls back to the uri when the record
      // names no title, and a venue's profile link is always the URL itself.
      ['routes/events.$did.$rkey.tsx', 'u.name ?? u.uri'],
      ['routes/venues.$did.tsx', 'link'],
      // Titles, at display type, and the handle under them.
      ['routes/events.$did.$rkey.tsx', 'event.name'],
      ['routes/venues.$did.tsx', 'title'],
      ['routes/venues.$did.tsx', 'profile.handle'],
      // The venue label, which falls back through handle to the bare DID,
      // and the address lines straight out of the record — which became
      // links into a map program in VEN-1005, except where the entry is not
      // an address at all and stays the paragraph it was.
      ['routes/events.$did.$rkey.tsx', 'venueLabel'],
      ['routes/events.$did.$rkey.tsx', 'venueName'],
      ['components/map-link.tsx', 'target.label'],
      ['routes/events.$did.$rkey.tsx', 'line.label'],
      // The status note, which is the record's status verbatim when it is
      // written without a `#` — no allowlist, no cap.
      ['routes/events.$did.$rkey.tsx', 'statusNote'],
      // Free-form tags and artist names. These are flex items, so an
      // unbreakable token is also their automatic minimum width.
      ['components/event-chrome.tsx', 'tag'],
      ['components/event-chrome.tsx', 'name'],
      ['routes/events.$did.$rkey.tsx', 'a.name'],
      // The activity feed: someone's own words, their name, and the event
      // they acted on.
      ['components/activity-feed.tsx', 'item.entry.text'],
      ['components/activity-feed.tsx', 'phrase'],
      ['components/activity-feed.tsx', 'event.name'],
      ['components/activity-feed.tsx', 'venue'],
      // The geo filter's city, straight off the URL with no length cap, and
      // sharing its row with the only control that clears the filter.
      ['components/event-filters.tsx', "search.city ?? 'your location'"],
      // The onboarding surfaces, which read the same uncapped values: a
      // locality off a record and a saved interest.
      ['routes/welcome.tsx', 'option.value'],
      ['routes/welcome.tsx', "region.city ?? 'your location'"],
      ['components/onboarding.tsx', 'interest'],
      ['components/onboarding.tsx', "region.city ?? 'you'"],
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
      // the first renamed site and never report the rest — so a rename
      // arriving in the same change as a missing wrap would hide it.
      if (found === 0) stale.push(`${file}: {${expression}}`)
    }
    // One assertion, not two: a failing `expect` ends the test, so asserting
    // staleness first would hide the offenders found in the same run — the
    // rename and the missing wrap usually arrive together.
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

  it('both routes take the external-link class from one place', () => {
    // Re-spelling it would drop the wrap again in whichever copy drifted —
    // the two were byte-identical before this was extracted.
    for (const file of [
      'routes/events.$did.$rkey.tsx',
      'routes/venues.$did.tsx',
    ]) {
      const source = readFileSync(join(SRC, file), 'utf8')
      expect(source, file).toContain('EXTERNAL_LINK_CLASS')
      // The discriminating part of it — `underline-offset-4` alone also
      // belongs to the venue-name links, which are not bare URLs.
      expect(source, file).not.toContain('decoration-foreground/30')
    }
  })

  it('the shell clips its own horizontal overflow as a backstop', () => {
    // The guard of last resort, for text this suite does not know about. It
    // belongs on <main>, NOT on the root element: measured on production at
    // 390px, an `overflow-x` there does stop the sideways scroll but also
    // kills the sticky header (it scrolled away to -600px instead of holding
    // at 0). `clip` rather than `hidden` so no scroll container is created —
    // nothing can be scrolled to, programmatically or by touch.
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
    // documented `body { overflow-x: hidden }`. Measured at 390px with the
    // page scrolled 600px: `html { overflow-x: clip }` leaves the header at
    // -600px, while the same declaration on `body`, and the `hidden` that
    // ships there today, both hold it at 0. So `body` is not the hazard this
    // forbids, and blocking it would forbid something measurably safe.
    //
    // Per rule, and both the longhand and the shorthand: `html, body { … }`,
    // an `@layer`-nested copy, `:root`, and `overflow: hidden` all set it on
    // the root while matching no `^html {` pattern.
    // Comments stripped first: the selector capture is "everything since the
    // last `}`", so a comment mentioning `html` above a `body` rule — this
    // file has one — would be read as part of that rule's selector and
    // reported as an html overflow rule that does not exist.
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
    // text — whose `shrink-0` says nothing about the URL.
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

    // An ancestor's wrap, on the other hand, does apply: `overflow-wrap` is
    // inherited, so hoisting it to the container really wraps the text and
    // must not be reported as missing.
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
    // All three broke the hand-rolled scanner this replaced; the parser
    // settles them. `return <p>` in particular read as a TS generic.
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
    // The parser's own backstop: a file it cannot read would quietly
    // contribute no nodes, and every guard above would pass it.
    const broken: string[] = []
    for (const path of sourceFiles()) {
      const source = parse(path)
      // `parseDiagnostics` is where createSourceFile records syntax errors,
      // and it is not on the public type — a narrow cast rather than a
      // suppression.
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
