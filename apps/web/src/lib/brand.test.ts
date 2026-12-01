import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
  BRAND_DESCRIPTION,
  BRAND_NAME,
  BRAND_NAME_WITHOUT_COMPANY,
  BRAND_SLUG,
  COMPANY_NAME,
  LAUNCHER_LABEL_BUDGET,
} from '#/lib/brand'
import { en } from '#/lib/i18n/messages'

const SRC = resolve(__dirname, '..')
const PACKAGES = resolve(SRC, '..', '..', '..', 'packages')
// This app's `src` first, so a path under two roots is reported relative to it.
const ROOTS = [
  SRC,
  resolve(PACKAGES, 'core', 'src'),
  resolve(PACKAGES, 'contracts', 'src'),
  resolve(SRC, '..', '..', 'api', 'src'),
]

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

/** Module specifiers are skipped: no viewer reads one. */
function literals(path: string): string[] {
  const source = parse(path)
  const out: string[] = []
  // `parent` is typed non-nullable, but the SourceFile root has none.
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

/** An import declaration, not a substring, which prose would satisfy. */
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

// `atoll` survives only as identifiers outside systems already hold (ics UID
// host, lexicon NSIDs, storage keys); renaming one breaks what points at it.
const IDENTIFIERS_ONLY = [
  'calendar/ics.ts',
  'constants.ts',
  'lib/onboarding/first-run.ts',
]

// Case-insensitive: "on+on" is a product name every time.
const SECOND_SPELLING = /\bon\+on\b/i

// A dot before it, or a dot and a letter after, is the hostname, not the name;
// a slash before it is an asset path under public/.
const WRITTEN_OUT = /(?<![./\w])onandon(?!\w|\.[a-z])/i

// The slug is derived from the name, so a hand-written copy of it is a second
// spelling that neither guard above would see.
const SLUG_SPELLED_OUT = new RegExp(`\\b${BRAND_SLUG}\\b`, 'i')

// Ampersand spellings (`&amp;`, nbsp) are case-insensitive; "on and on" is
// ordinary prose, so only capitals at both ends mark it as the brand.
const SEP = /(?:\s|&nbsp;)*/.source
const RETIRED_AMPERSAND = new RegExp(`\\bon${SEP}(?:&amp;|&)${SEP}on\\b`, 'i')
const RETIRED_SPELLED_OUT = new RegExp(`\\bOn${SEP}[Aa]nd${SEP}On\\b`)
const RETIRED_VENUE_EVENTS = /\b(?:Venue|VENUE) +(?:Events|events|EVENTS)\b/
const PREVIOUS_SPELLINGS = [
  RETIRED_AMPERSAND,
  RETIRED_SPELLED_OUT,
  RETIRED_VENUE_EVENTS,
]

// Where the name may reach a viewer; each must import it from brand.ts.
const SURFACES = [
  'components/site-header.tsx',
  'components/add-event-dialog.tsx',
  'routes/__root.tsx',
  'routes/welcome.tsx',
  'openapi.ts',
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
    for (const hardcode of ['on+on', 'On+On', 'ON+ON', 'Welcome to on+on']) {
      expect(SECOND_SPELLING.test(hardcode)).toBe(true)
    }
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
      'Published to onandon.',
    ]) {
      expect(WRITTEN_OUT.test(hardcode)).toBe(true)
    }
    for (const prose of [
      'on and on',
      'on+on',
      BRAND_NAME,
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
      'On\u00a0&\u00a0On',
      'On&nbsp;&amp;&nbsp;On', // the same intent, typed instead of pasted
      'On&nbsp;&amp; On', // and half-applied, which is how it really arrives
      'On&On',
      'Welcome to On & On',
    ]) {
      expect(RETIRED_AMPERSAND.test(hardcode)).toBe(true)
    }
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
    const prose =
      '// reaches #/lib/brand by relative path\nexport const x = 1\n'
    const reader =
      "import { BRAND_NAME } from '#/lib/brand'\nexport { BRAND_NAME }\n"
    expect(readsBrandIn(parseSource(prose, 'prose.ts'))).toBe(false)
    expect(readsBrandIn(parseSource(reader, 'reader.ts'))).toBe(true)
  })

  it('is the umbrella company, in the spelling the site shows', () => {
    expect(BRAND_NAME).toBe('on+on events')
    expect(BRAND_NAME).toBe(BRAND_NAME.toLowerCase())
  })

  it('leads with the company, which is what lets the header drop it', () => {
    expect(BRAND_NAME.startsWith(COMPANY_NAME)).toBe(true)
    expect(BRAND_NAME_WITHOUT_COMPANY).toBe('events')
  })

  it('fits under a home screen icon whole, which is why there is no short form', () => {
    expect(BRAND_NAME.length).toBeLessThanOrEqual(LAUNCHER_LABEL_BUDGET)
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
