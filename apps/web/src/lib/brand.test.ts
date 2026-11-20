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
// Scanned alongside this app's own source: the SSR'd HTML is assembled from
// core's reads too (VEN-1108), the lexicon NSIDs carrying the old name are
// declared in contracts beside the schemas for the records they name, and
// apps/api serves the calendar's filename and the feed's title at the same
// URLs this app does. This app's own `src` stays first, so a path that could
// be matched under two roots is reported relative to it.
const ROOTS = [
  SRC,
  resolve(PACKAGES, 'core', 'src'),
  resolve(PACKAGES, 'contracts', 'src'),
  resolve(SRC, '..', '..', 'api', 'src'),
]

// A rename is only done if it reached every surface a viewer can read, and
// those are scattered. `SURFACES` below is the count, not prose. The invariant
// is structural rather than visual: the name is written once, in brand.ts, and
// every surface reads it from there. A new surface that hardcodes the words
// passes the "no old name" scan but fails the single-spelling one. Read through
// the TypeScript parser rather than over the raw text: both names are discussed
// at length in comments, and a text scan counts those.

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
function parse(path: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
}

/**
 * Module specifiers are skipped: no viewer reads one, and the workspace
 * packages are scoped `@atoll/*` (VEN-1107) while the product is not called
 * that — every `import … from '@atoll/core/…'` would otherwise report as a
 * leftover of the old name.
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
 * satisfies — a comment explaining why a module reaches brand.ts by relative
 * path passed this check for a while. Match on the module name, not the prefix.
 */
function readsBrand(path: string): boolean {
  const source = parse(path)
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

// The old name survives as an identifier in these files and nowhere else: the
// iCalendar UID host, one set of localStorage keys, and two lexicon NSIDs —
// both now declared once in contracts, which is why this lists one file where
// it used to list two. Each is a key something outside this repo already
// holds. Paths are relative to whichever package they are in, so
// `constants.ts` is contracts'. Deliberately a whole-word scan rather than
// `atoll.events`, which walked past `atoll-saved.ics` in a Content-Disposition
// header. `\b` still spares `atoll_sid` and `__atoll_venue_label_memo__`,
// which no viewer can read.
const IDENTIFIERS_ONLY = [
  'calendar/ics.ts',
  'constants.ts',
  'lib/onboarding/first-run.ts',
]

// Any capitalisation of the name that a hardcode would plausibly carry.
// Case-insensitive, which the first name could not afford to be: "venue events"
// is also an ordinary noun phrase. "onandon" is not English in any casing.
const SECOND_SPELLING = /\bonandon\b/i

// The two names this one replaced, neither of which survives as an identifier.
// Three patterns rather than one: an ampersand between two spaces has spellings
// a plain ` & ` walks past — `&amp;`, a non-breaking space either as U+00A0 or
// `&nbsp;`, no space at all, and the ampersand written out. The ampersand forms
// can be case-insensitive, since "on & on" in a string is a product name every
// time. The written-out form cannot: "on and on" is the adverbial phrase, so
// only a capital at both ends tells it from a brand.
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
// rather than spell it, which is what makes the scan above cover them.
// Relative to whichever root holds it, like the paths `spelling` reports: the
// consent screen is rendered from OAuth client metadata, which is core's since
// VEN-1109.
const SURFACES = [
  'components/site-header.tsx',
  'routes/__root.tsx',
  'routes/welcome.tsx',
  'auth/client-metadata.ts',
  'calendar/ics.ts',
  // The calendar and the feed, which the API serves — this app keeps only the
  // addresses they used to be served at (lib/api/moved.ts).
  'routes/calendar.ts',
  // The install dialog and the label under the home screen icon.
  'lib/pwa/manifest.ts',
  // The Saved page: copy that arrived on a branch cut before the rename
  // existed, so no PR's test run ever saw the two together.
  'routes/saved.tsx',
  // The title a feed reader files the viewer's RSS subscription under.
  'feed/rss.ts',
]

describe('product name', () => {
  // core's, not this app's: the name is served to a viewer's PDS as OAuth
  // client metadata, so it has to live where the backend can read it, and
  // `lib/brand.ts` re-exports it from there.
  it('is spelled in exactly one place', () => {
    expect(spelling(SECOND_SPELLING)).toEqual(['brand.ts'])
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
      'Onandon',
      'onandon',
      'ONANDON',
      'OnAndOn', // camel-cased out of habit
      'Welcome to Onandon',
    ]) {
      expect(SECOND_SPELLING.test(hardcode)).toBe(true)
    }
    // And the phrases it must not mistake for the brand, or the guard earns an
    // allowlist entry that hides the next real hardcode.
    for (const prose of ['on and on', 'later on', 'on or off']) {
      expect(SECOND_SPELLING.test(prose)).toBe(false)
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
    // had chosen not to import. core's brand.ts is where the name is spelled,
    // so it names this app's copy in prose and imports nothing.
    expect(readsBrand(join(ROOTS[1], 'brand.ts'))).toBe(false)
  })

  it('reads as a product name, not a hostname', () => {
    expect(BRAND_NAME).toBe('onandon')
    // Pinned as its own assertion: the equality above would also pass if
    // someone "fixed" the capital and updated the constant to match.
    expect(BRAND_NAME).toBe(BRAND_NAME.toLowerCase())
  })

  it('fits under a home screen icon', () => {
    // The budget the derivation in brand.ts is for, asserted rather than described.
    expect(BRAND_SHORT_NAME.length).toBeLessThanOrEqual(LAUNCHER_LABEL_BUDGET)
    // A prefix rather than equality, because the derivation falls back to the
    // first word for a name too long to fit.
    expect(BRAND_NAME.startsWith(BRAND_SHORT_NAME)).toBe(true)
  })

  it('goes under the icon whole while the name is short enough', () => {
    // The branch the current name takes, pinned separately so a rename that
    // silently starts truncating fails here rather than passing the prefix
    // check above.
    expect(BRAND_SHORT_NAME).toBe(BRAND_NAME)
  })

  it('falls back to the first word for a name that would not fit', () => {
    // The other branch, which no constant exercises now that the name is seven
    // characters. A made-up name rather than the retired one, which the scan
    // above says survives in no literal — and a fixture is a literal. Both
    // fixtures are as long as they say: twelve is over the budget and loses its
    // second word, eleven is exactly on it and keeps both.
    expect('Twelve Chars').toHaveLength(LAUNCHER_LABEL_BUDGET + 1)
    expect('Eleven Char').toHaveLength(LAUNCHER_LABEL_BUDGET)
    expect(shortName('Twelve Chars')).toBe('Twelve')
    expect(shortName('Eleven Char')).toBe('Eleven Char')
    expect(shortName(BRAND_NAME)).toBe(BRAND_NAME)
  })

  it('carries into a filename without anything a header has to quote', () => {
    expect(BRAND_SLUG).toBe('onandon')
    expect(BRAND_SLUG).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  })
})

// The page description moved to the catalogs, so a Swedish document gets a
// Swedish snippet. BRAND_DESCRIPTION stayed for the locale-less PWA manifest,
// leaving the same sentence in two places; this is what keeps them one.
describe('the brand description and its catalog entry', () => {
  it('say the same thing, so the page and the install dialog agree', () => {
    expect(en['meta.description']).toBe(BRAND_DESCRIPTION)
  })

  it('names the app in the catalog tagline without repeating the brand', () => {
    // The title is built as `${BRAND_NAME} — ${t('meta.tagline')}`, so a
    // tagline that also carried the name would print it twice.
    expect(en['meta.tagline']).not.toContain(BRAND_NAME)
  })
})
