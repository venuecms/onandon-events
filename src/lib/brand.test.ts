import { readFileSync, readdirSync } from 'node:fs'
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

// VEN-1015 renamed the product from atoll.events to Venue Events, and VEN-1095
// renamed it again to On & On. A rename is only done if it reached every
// surface a viewer can read, and those are scattered: the header, the document
// title, the footer, the onboarding heading, the consent screen their PDS
// renders from our OAuth metadata, the calendar file their calendar program
// imports, the install dialog and home screen label, and the Saved page's
// account of what the index holds. A screenshot of the header proves one of
// eight.
//
// Treat `SURFACES` below as the count, not this sentence — the list is
// executable and this is prose, and the Saved page is here because the prose
// was the half that drifted.
//
// So the invariant here is structural rather than visual: the name is
// written once, in brand.ts, and every surface reads it from there. A new
// surface that hardcodes the words still passes the "no old name" scan but
// fails the single-spelling one, which is the drift worth catching — two
// spellings of a product name diverge silently and only a human eye notices.
//
// Read through the TypeScript parser rather than over the raw text: both
// names are discussed at length in the comments that explain this very
// decision, and a text scan counts those as occurrences. What can reach a
// viewer is a literal, so literals are what gets scanned.

/** Every shipped `.ts`/`.tsx` under src — the test files are not surfaces. */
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

/**
 * The text of every string, template chunk and run of JSX prose in a file.
 * Template chunks count separately, which is what we want: an interpolation
 * can only ever be shorter than the name, so no literal is split across one.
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

function literals(path: string): string[] {
  const source = parse(path)
  const out: string[] = []
  const walk = (node: ts.Node) => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      out.push(node.text)
    }
    ts.forEachChild(node, walk)
  }
  walk(source)
  return out
}

/**
 * Whether a file imports brand.ts, however it spells the path.
 *
 * An import declaration rather than a substring of the source, because a
 * substring is satisfied by prose: `lib/pwa/manifest.ts` has a comment
 * explaining why it reaches brand.ts by relative path, and that comment
 * alone passed this check for a while. The spellings in use are `#/lib/brand`
 * and `../brand.ts` — the latter so a plain `node scripts/…` run can resolve
 * the module — so match on the module name, not on the prefix.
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

function spelling(pattern: RegExp): string[] {
  return sourceFiles()
    .filter((path) => literals(path).some((text) => pattern.test(text)))
    .map((path) => relative(SRC, path).split('\\').join('/'))
    .sort()
}

// The old name survives as an identifier in these files and nowhere
// else. Each is a key something outside this repo already holds, so
// rewriting it renames nothing and breaks what points at it:
//
//  - the iCalendar UID host, which is how a viewer's calendar program files
//    a saved event; re-keying it turns the next export of a show they
//    already have into a duplicate rather than an update (ics.test.ts pins
//    it from the other side),
//  - two lexicon NSIDs, which name records already written to viewers' own
//    repos,
//  - one set of localStorage keys, holding onboarding state and interests
//    on devices we will never see again. (The activity column's closed
//    preference was a second set until VEN-1062 removed the ✕ that wrote
//    it; the key left on those devices is read by nothing.)
//
// Deliberately a whole-word scan rather than `atoll.events`: the review that
// followed this rename found `atoll-saved.ics` in a Content-Disposition
// header, which the narrower pattern walked straight past. `\b` still spares
// `atoll_sid` and `__atoll_venue_label_memo__`, where the underscore is a
// word character — both are internal keys with no viewer-readable surface.
const IDENTIFIERS_ONLY = [
  'lib/calendar/ics.ts',
  'lib/curation/types.ts',
  'lib/onboarding/first-run.ts',
  'lib/venues/types.ts',
]

// Any capitalisation of the name that a hardcode would plausibly carry.
// Case-insensitive, which the previous name could not afford to be: "venue
// events" is also an ordinary noun phrase — `lib/venues/functions.ts` throws
// "invalid venue events request" — so that guard needed a capital V to tell a
// sentence from a brand. The ampersand does that job here on its own. English
// writes the adverbial form "on and on"; "on & on" in a string is the product
// every time, so nothing is given up by catching every casing of it.
//
// The ampersand is also why both halves of the separator are alternations
// rather than the old ` +`. A hardcode of this name has spellings the old one
// could not, and all of them render as the product:
//
//  - `&amp;`, because the author was writing JSX prose and escaped out of
//    habit,
//  - a non-breaking space, to keep the three words off two lines — as the
//    U+00A0 character if the words were pasted out of the design, as `&nbsp;`
//    if they were typed, which is the likelier of the two in JSX,
//  - no space at all.
//
// Every one of them walked past a pattern of literal spaces around a literal
// `&`. Erring wide is deliberate: this guard failing is a person reading a
// diff, and this guard passing wrongly is a second spelling in production.
// Nothing in the tree matches by accident today, and a sentence that one day
// does — "later on & on the way" — is cheap to rephrase.
const SEP = /(?:\s|&nbsp;)*/.source
const SECOND_SPELLING = new RegExp(`\\bon${SEP}(?:&amp;|&)${SEP}on\\b`, 'i')

// And the name VEN-1095 replaced, which unlike `atoll` survives nowhere: it
// was never an identifier, only words on a screen, so there is nothing outside
// this repo holding it and no reason for a literal to keep it. Capital V for
// the reason the pattern above no longer needs one — the lowercase prose
// phrase is still in `lib/venues/functions.ts` and is not a leftover.
const PREVIOUS_SPELLING = /\b(?:Venue|VENUE) +(?:Events|events|EVENTS)\b/

// Where the name is allowed to reach a viewer. Each must read it from
// brand.ts rather than spell it, which is what makes the scan above cover
// them.
const SURFACES = [
  'components/site-header.tsx',
  'routes/__root.tsx',
  'routes/welcome.tsx',
  'routes/api/calendar[.]ics.ts',
  'lib/auth/client-metadata.ts',
  'lib/calendar/ics.ts',
  // The seventh, since VEN-1016: the install dialog and the label under the
  // home screen icon.
  'lib/pwa/manifest.ts',
  // The eighth. The Saved page names the product in three sentences about
  // what the index does and does not hold — copy that arrived with VEN-1000,
  // on a branch cut before the rename existed, so no PR's test run ever saw
  // the two together. What caught it was the `\batoll\b` scan once both were
  // in `dev`; it is listed here so the page is held to reading the shared
  // name from now on, which is the weaker of the two guarantees.
  'routes/saved.tsx',
  // The ninth, since VEN-1077: the title a feed reader files the viewer's
  // RSS subscription under, which sits in their reader's sidebar next to
  // every other feed they follow.
  'lib/feed/rss.ts',
]

describe('product name', () => {
  it('is spelled in exactly one place', () => {
    expect(spelling(SECOND_SPELLING)).toEqual(['lib/brand.ts'])
  })

  it('leaves the old name behind only where it is an identifier', () => {
    expect(spelling(/\batoll\b/i)).toEqual(IDENTIFIERS_ONLY)
  })

  it('leaves the name it replaced behind nowhere', () => {
    expect(spelling(PREVIOUS_SPELLING)).toEqual([])
  })

  it('catches the spellings an ampersand makes possible', () => {
    // The guard above only reports files, so a hole in the pattern reads as
    // "no second spelling" — the same answer as success. These are the forms
    // a hardcode plausibly takes, asserted against the pattern directly.
    for (const hardcode of [
      'On & On',
      'on & on',
      'ON & ON',
      'On &amp; On', // JSX prose, escaped out of habit
      // Escaped rather than typed: a literal U+00A0 here is invisible in
      // review and the next reformat may quietly turn it back into a space.
      'On\u00a0&\u00a0On',
      'On&nbsp;&amp;&nbsp;On', // the same intent, typed instead of pasted
      'On&nbsp;&amp; On', // and half-applied, which is how it really arrives
      'On&On',
      'Welcome to On & On',
    ]) {
      expect(SECOND_SPELLING.test(hardcode)).toBe(true)
    }
    // And the phrase it must not mistake for the brand, or the guard earns an
    // allowlist entry that hides the next real hardcode.
    for (const prose of ['on and on', 'later on', 'on or off']) {
      expect(SECOND_SPELLING.test(prose)).toBe(false)
    }
  })

  it.each(SURFACES)('%s reads the shared name', (surface) => {
    expect(readsBrand(join(SRC, surface))).toBe(true)
  })

  it('is not satisfied by a file that merely discusses brand.ts', () => {
    // The negative control the check above needs. It read the raw source
    // once, and a surface passed on the strength of a comment that named
    // the module it had chosen not to import. brand.ts is entirely about
    // brand.ts and imports nothing from it.
    expect(readsBrand(join(SRC, 'lib/brand.ts'))).toBe(false)
  })

  it('reads as a product name, not a hostname', () => {
    expect(BRAND_NAME).toBe('On & On')
  })

  it('fits under a home screen icon', () => {
    // The budget the derivation in brand.ts is for, asserted rather than
    // described.
    expect(BRAND_SHORT_NAME.length).toBeLessThanOrEqual(LAUNCHER_LABEL_BUDGET)
    // And it has to still be the product: an abbreviation nobody chose would
    // be worse than the truncation it avoids. A prefix rather than equality,
    // because the derivation falls back to the first word for a name too long
    // to fit — which is the case this product was in until VEN-1095.
    expect(BRAND_NAME.startsWith(BRAND_SHORT_NAME)).toBe(true)
  })

  it('goes under the icon whole while the name is short enough', () => {
    // The branch the current name actually takes, pinned separately so a
    // rename that silently starts truncating fails here rather than passing
    // the prefix check above. "On" alone is not the product.
    expect(BRAND_SHORT_NAME).toBe(BRAND_NAME)
  })

  it('falls back to the first word for a name that would not fit', () => {
    // The other branch, which no constant exercises now that the name is
    // seven characters. Without this the fallback is unreachable code that
    // only a future rename would run, and only in production.
    //
    // A made-up name rather than the retired one, which is the case this is
    // really about (twelve characters, cut to "Venue"): the scan above says
    // that name survives in no literal, and a fixture is a literal. Spelling
    // it here would make this file the one place it still lives, which is how
    // the next rename's leftovers get excused as test data.
    // Both fixtures are as long as they say, so the boundary is readable
    // without counting: twelve is over the budget and loses its second word,
    // eleven is exactly on it and keeps both.
    expect('Twelve Chars').toHaveLength(LAUNCHER_LABEL_BUDGET + 1)
    expect('Eleven Char').toHaveLength(LAUNCHER_LABEL_BUDGET)
    expect(shortName('Twelve Chars')).toBe('Twelve')
    expect(shortName('Eleven Char')).toBe('Eleven Char')
    expect(shortName(BRAND_NAME)).toBe(BRAND_NAME)
  })

  it('carries into a filename without anything a header has to quote', () => {
    expect(BRAND_SLUG).toBe('on-on')
    expect(BRAND_SLUG).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  })
})

// VEN-1096: the page description moved to the catalogs, so a Swedish document
// gets a Swedish search snippet. BRAND_DESCRIPTION stayed for the PWA
// manifest, which has no locale to read — leaving the same sentence written in
// two places, which is the drift the constant was created to prevent in the
// first place. This is the guard that keeps them one sentence.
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
