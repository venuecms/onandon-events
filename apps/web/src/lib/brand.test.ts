import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
  BRAND_DESCRIPTION,
  BRAND_NAME,
  BRAND_SHORT_NAME,
  BRAND_SLUG,
  LAUNCHER_LABEL_BUDGET,
  shortName,
} from '#/lib/brand'
import { en } from '#/lib/i18n/messages'

const SRC = resolve(__dirname, '..')
const PACKAGES = resolve(SRC, '..', '..', '..', 'packages')
// The SSR'd HTML is assembled from core's reads too, the lexicon NSIDs carrying
// an older name are declared in contracts, and apps/api serves the calendar and
// the feed at the same URLs this app does. This app's own `src` stays first, so
// a path under two roots is reported relative to it.
const ROOTS = [
  SRC,
  resolve(PACKAGES, 'core', 'src'),
  resolve(PACKAGES, 'contracts', 'src'),
  resolve(SRC, '..', '..', 'api', 'src'),
]

/**
 * Every shipped `.ts`/`.tsx` the app renders from, this package's and core's —
 * the test files are not surfaces, and nor are core's fixtures.
 */
function sourceFiles(): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== 'test') walk(path)
      } else if (
        /\.tsx?$/.test(entry.name) &&
        !/\.test\.tsx?$/.test(entry.name)
      ) {
        out.push(path)
      }
    }
  }
  for (const root of ROOTS) walk(root)
  return out
}

/**
 * Template chunks count separately, which is what we want: an interpolation can
 * only ever be shorter than the name, so no literal is split across one.
 */
function parseSource(text: string, path: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
}

function parse(path: string): ts.SourceFile {
  return parseSource(readFileSync(path, 'utf8'), path)
}

/**
 * Module specifiers are skipped: no viewer reads one, and a scan over them
 * would report every `import … from '@onandon/core/…'`.
 */
function literals(path: string): string[] {
  const source = parse(path)
  const out: string[] = []
  // `parent` is declared non-nullable, but the SourceFile at the top of this
  // walk has none.
  const parentOf = (node: ts.Node): ts.Node | undefined => node.parent
  const walk = (node: ts.Node) => {
    const parent = parentOf(node)
    const isSpecifier =
      parent !== undefined &&
      ((ts.isImportDeclaration(parent) && parent.moduleSpecifier === node) ||
        (ts.isExportDeclaration(parent) && parent.moduleSpecifier === node) ||
        (ts.isCallExpression(parent) &&
          parent.expression.kind === ts.SyntaxKind.ImportKeyword &&
          parent.arguments[0] === node))
    if (
      !isSpecifier &&
      (ts.isStringLiteralLike(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node) ||
        ts.isJsxText(node))
    ) {
      out.push(node.text)
    }
    ts.forEachChild(node, walk)
  }
  walk(source)
  return out
}

/**
 * An import declaration rather than a substring of the source, which prose
 * satisfies. Match on the module name, not the prefix.
 */
function readsBrandIn(source: ts.SourceFile): boolean {
  let found = false
  source.forEachChild((node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      /(?:^|\/)brand(?:\.ts)?$/.test(node.moduleSpecifier.text)
    ) {
      found = true
    }
  })
  return found
}

function readsBrand(path: string): boolean {
  return readsBrandIn(parse(path))
}

/** A SURFACES entry resolved against the root that holds it. */
function surfacePath(surface: string): string {
  const path = ROOTS.map((root) => join(root, surface)).find((candidate) =>
    existsSync(candidate),
  )
  if (path === undefined) throw new Error(`no surface at ${surface}`)
  return path
}

function spelling(pattern: RegExp): string[] {
  return sourceFiles()
    .filter((path) => literals(path).some((text) => pattern.test(text)))
    .map((path) =>
      relative(ROOTS.find((root) => path.startsWith(root)) ?? SRC, path)
        .split('\\')
        .join('/'),
    )
    .sort()
}

// `atoll` survives as an identifier in these files and nowhere else: the
// iCalendar UID host, two lexicon NSIDs, and one set of localStorage keys. Each
// is a key something outside this repo already holds, and renaming one renames
// nothing while breaking what points at it. Paths are relative to whichever
// package they are in, so `constants.ts` is contracts'. A whole-word scan
// rather than `atoll.events`, which walked past an `atoll-saved.ics`
// Content-Disposition header; `\b` spares `atoll_sid` and `atoll_location`,
// where the next character is a word character, but not the `atoll:` storage
// keys — which is why first-run.ts is listed.
const IDENTIFIERS_ONLY = [
  'calendar/ics.ts',
  'constants.ts',
  'lib/onboarding/first-run.ts',
]

// Any capitalisation a hardcode would plausibly carry. Case-insensitive, which
// the first name could not afford to be: "venue events" is also an ordinary
// noun phrase, where "on+on" is a product name every time.
const SECOND_SPELLING = /\bon\+on\b/i

// The brand written out rather than spelled the way the site shows it. Not a
// retired name — it is what `on+on` says — but a literal carrying it is a
// hardcode in the wrong spelling. A dot before it, or a dot and a letter
// after, is the deployment's hostname rather than its name; a dot at the end
// of a sentence is not, which is why the trailing exclusion needs the letter.
const WRITTEN_OUT = /(?<![.\w])onandon(?!\w|\.[a-z])/i

// The slug is derived from the name, so a hand-written copy of it is a second
// spelling that neither guard above would see.
const SLUG_SPELLED_OUT = new RegExp(`\\b${BRAND_SLUG}\\b`, 'i')

// The two names this one replaced. Three patterns rather than one: an ampersand
// between two spaces has spellings a plain ` & ` walks past — `&amp;`, a
// non-breaking space either as U+00A0 or `&nbsp;`, no space at all, and the
// ampersand written out. The ampersand forms can be case-insensitive, since
// "on & on" in a string is a product name every time. The written-out form
// cannot: "on and on" is the adverbial phrase, so only a capital at both ends
// tells it from a brand.
const SEP = /(?:\s|&nbsp;)*/.source
const RETIRED_AMPERSAND = new RegExp(`\\bon${SEP}(?:&amp;|&)${SEP}on\\b`, 'i')
const RETIRED_SPELLED_OUT = new RegExp(`\\bOn${SEP}[Aa]nd${SEP}On\\b`)
// Capital V for the reason `SECOND_SPELLING` no longer needs one: the lowercase
// prose phrase in `lib/venues/functions.ts` is not a leftover.
const RETIRED_VENUE_EVENTS = /\b(?:Venue|VENUE) +(?:Events|events|EVENTS)\b/
const PREVIOUS_SPELLINGS = [
  RETIRED_AMPERSAND,
  RETIRED_SPELLED_OUT,
  RETIRED_VENUE_EVENTS,
]

// Where the name is allowed to reach a viewer. Each must read it from brand.ts
// rather than spell it, which is what makes the scan above cover them. Relative
// to whichever root holds it, like the paths `spelling` reports.
const SURFACES = [
  'components/site-header.tsx',
  'routes/__root.tsx',
  'routes/welcome.tsx',
  'routes/api/calendar[.]ics.ts',
  'auth/client-metadata.ts',
  'calendar/ics.ts',
  'routes/calendar.ts',
  'lib/pwa/manifest.ts',
  'routes/saved.tsx',
  'feed/rss.ts',
]

describe('product name', () => {
  it('is spelled in exactly one place', () => {
    expect(spelling(SECOND_SPELLING)).toEqual(['brand.ts'])
  })

  it('is never written out where a viewer can read it', () => {
    expect(spelling(WRITTEN_OUT)).toEqual([])
  })

  it('derives the filename slug rather than spelling it out', () => {
    expect(spelling(SLUG_SPELLED_OUT)).toEqual([])
  })

  it('leaves the old name behind only where it is an identifier', () => {
    expect(spelling(/\batoll\b/i)).toEqual(IDENTIFIERS_ONLY)
  })

  it('leaves the names it replaced behind nowhere', () => {
    for (const pattern of PREVIOUS_SPELLINGS) {
      expect(spelling(pattern)).toEqual([])
    }
  })

  it('catches a hardcode of the name in any casing', () => {
    // The guard above only reports files, so a hole in the pattern reads as "no
    // second spelling" — the same answer as success. Asserted against the
    // pattern.
    for (const hardcode of [
      'on+on',
      'On+On',
      'ON+ON',
      'on+on events',
      'Welcome to on+on',
    ]) {
      expect(SECOND_SPELLING.test(hardcode)).toBe(true)
    }
    // And the phrases it must not mistake for the brand, or the guard earns an
    // allowlist entry that hides the next real hardcode.
    for (const prose of ['on and on', 'later on', 'on or off']) {
      expect(SECOND_SPELLING.test(prose)).toBe(false)
    }
  })

  it('catches the written-out brand without catching the prose phrase', () => {
    for (const hardcode of [
      'onandon',
      'Onandon',
      'ONANDON',
      'onandon events',
      // A sentence ending on the name, which the hostname exclusion must not
      // read as a domain.
      'Published to onandon.',
    ]) {
      expect(WRITTEN_OUT.test(hardcode)).toBe(true)
    }
    for (const prose of [
      'on and on',
      'on+on',
      BRAND_NAME,
      // Hostnames, which are identifiers and spelled however DNS has them.
      'https://events.onandon.cc',
      'onandon.example',
      'api-events.onandon.cc',
      'onandon.cc',
    ]) {
      expect(WRITTEN_OUT.test(prose)).toBe(false)
    }
  })

  it('catches the spellings the retired three-word name made possible', () => {
    for (const hardcode of [
      'On & On',
      'on & on',
      'ON & ON',
      'On &amp; On', // JSX prose, escaped out of habit
      // Escaped rather than typed: a literal U+00A0 here is invisible in review.
      'On\u00a0&\u00a0On',
      'On&nbsp;&amp;&nbsp;On', // the same intent, typed instead of pasted
      'On&nbsp;&amp; On', // and half-applied, which is how it really arrives
      'On&On',
      'Welcome to On & On',
    ]) {
      expect(RETIRED_AMPERSAND.test(hardcode)).toBe(true)
    }
    // Capitals at both ends are what carry it, so the prose phrase and its
    // sentence-initial casing both have to miss — and so does the current name,
    // or this guard fails on brand.ts itself.
    for (const hardcode of ['On and On', 'On And On', 'On&nbsp;and On']) {
      expect(RETIRED_SPELLED_OUT.test(hardcode)).toBe(true)
    }
    for (const prose of ['on and on', 'On and on', BRAND_NAME]) {
      expect(RETIRED_SPELLED_OUT.test(prose)).toBe(false)
    }
  })

  it.each(SURFACES)('%s reads the shared name', (surface) => {
    expect(readsBrand(surfacePath(surface))).toBe(true)
  })

  it('is not satisfied by a file that merely discusses brand.ts', () => {
    // The negative control the check above needs: it read the raw source once,
    // and a surface passed on the strength of a comment naming the module it
    // had chosen not to import. Fixtures rather than a real file, so stripping
    // a comment somewhere cannot quietly retire the control.
    const prose =
      '// reaches #/lib/brand by relative path\nexport const x = 1\n'
    const reader =
      "import { BRAND_NAME } from '#/lib/brand'\nexport { BRAND_NAME }\n"
    expect(readsBrandIn(parseSource(prose, 'prose.ts'))).toBe(false)
    expect(readsBrandIn(parseSource(reader, 'reader.ts'))).toBe(true)
  })

  it('names the events listing, in the spelling the site shows', () => {
    expect(BRAND_NAME).toBe('on+on events')
    // Pinned as its own assertion: the equality above would also pass if
    // someone "fixed" the capital and updated the constant to match.
    expect(BRAND_NAME).toBe(BRAND_NAME.toLowerCase())
  })

  it('fits under a home screen icon', () => {
    expect(BRAND_SHORT_NAME.length).toBeLessThanOrEqual(LAUNCHER_LABEL_BUDGET)
    // A prefix rather than equality, because the derivation falls back to the
    // first word for a name too long to fit.
    expect(BRAND_NAME.startsWith(BRAND_SHORT_NAME)).toBe(true)
  })

  it('drops to the first word under the icon, which the whole name overflows', () => {
    expect(BRAND_SHORT_NAME).toBe('on+on')
  })

  it('falls back to the first word for a name that would not fit', () => {
    // Both fixtures are as long as they say: twelve is over the budget and
    // loses its second word, eleven is exactly on it and keeps both.
    expect('Twelve Chars').toHaveLength(LAUNCHER_LABEL_BUDGET + 1)
    expect('Eleven Char').toHaveLength(LAUNCHER_LABEL_BUDGET)
    expect(shortName('Twelve Chars')).toBe('Twelve')
    expect(shortName('Eleven Char')).toBe('Eleven Char')
  })

  it('carries into a filename without anything a header has to quote', () => {
    expect(BRAND_SLUG).toBe('on-on-events')
    expect(BRAND_SLUG).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  })
})

describe('the brand description and its catalog entry', () => {
  it('say the same thing, so the page and the install dialog agree', () => {
    expect(en['meta.description']).toBe(BRAND_DESCRIPTION)
  })

  it('names the app in the catalog tagline without repeating the brand', () => {
    expect(en['meta.tagline']).not.toContain(BRAND_NAME)
  })
})
