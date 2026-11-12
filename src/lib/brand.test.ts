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

// VEN-1015 renamed the product from atoll.events to Venue Events, VEN-1095
// renamed it again to On & On, VEN-1102 respelled that as a single word and
// VEN-1104 lowercased it to onandon. A rename is only done if it reached every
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
// Case-insensitive, which the first name could not afford to be: "venue
// events" is also an ordinary noun phrase — `lib/venues/functions.ts` throws
// "invalid venue events request" — so that guard needed a capital V to tell a
// sentence from a brand. One word spares this one the question entirely.
// "onandon" is not English in any casing, so every casing of it is the
// product, and there is no separator left to spell three ways.
//
// That last part is what VEN-1102 bought. The separator alternations below
// are now the retired name's problem rather than this pattern's.
const SECOND_SPELLING = /\bonandon\b/i

// The two names this one replaced. Neither survives as an identifier the way
// `atoll` does — both were only ever words on a screen, so nothing outside
// this repo holds them and no literal has a reason to keep them.
//
// VEN-1095's name is three patterns rather than one because an ampersand
// between two spaces has spellings a plain ` & ` walks straight past, and all
// of them render as the product:
//
//  - `&amp;`, because the author was writing JSX prose and escaped out of
//    habit,
//  - a non-breaking space, to keep the three words off two lines — as the
//    U+00A0 character if the words were pasted out of the design, as `&nbsp;`
//    if they were typed, which is the likelier of the two in JSX,
//  - no space at all,
//  - and, since the rename that spelled the words shut, the ampersand written
//    out: `On and On` is the spelling somebody reaches for when they remember
//    three words and not which punctuation joined them.
//
// The ampersand forms can be case-insensitive because "on & on" in a string
// is a product name every time. The written-out form cannot: "on and on" is
// the adverbial phrase and belongs in prose, so only a capital at both ends
// tells it from a brand. Erring wide is deliberate — this guard failing is a
// person reading a diff, and this guard passing wrongly is a second spelling
// in production.
const SEP = /(?:\s|&nbsp;)*/.source
const RETIRED_AMPERSAND = new RegExp(`\\bon${SEP}(?:&amp;|&)${SEP}on\\b`, 'i')
const RETIRED_SPELLED_OUT = new RegExp(`\\bOn${SEP}[Aa]nd${SEP}On\\b`)
// Capital V for the reason `SECOND_SPELLING` no longer needs one — the
// lowercase prose phrase is still in `lib/venues/functions.ts` and is not a
// leftover.
const RETIRED_VENUE_EVENTS = /\b(?:Venue|VENUE) +(?:Events|events|EVENTS)\b/
const PREVIOUS_SPELLINGS = [
  RETIRED_AMPERSAND,
  RETIRED_SPELLED_OUT,
  RETIRED_VENUE_EVENTS,
]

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

  it('leaves the names it replaced behind nowhere', () => {
    for (const pattern of PREVIOUS_SPELLINGS) {
      expect(spelling(pattern)).toEqual([])
    }
  })

  it('catches a hardcode of the name in any casing', () => {
    // The guard above only reports files, so a hole in the pattern reads as
    // "no second spelling" — the same answer as success. These are the forms
    // a hardcode plausibly takes, asserted against the pattern directly.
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
    // allowlist entry that hides the next real hardcode. The adverbial phrase
    // is the one that matters: one word is what makes catching every casing
    // free, and it is only free while the spaced form stays out.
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
      // Escaped rather than typed: a literal U+00A0 here is invisible in
      // review and the next reformat may quietly turn it back into a space.
      'On\u00a0&\u00a0On',
      'On&nbsp;&amp;&nbsp;On', // the same intent, typed instead of pasted
      'On&nbsp;&amp; On', // and half-applied, which is how it really arrives
      'On&On',
      'Welcome to On & On',
    ]) {
      expect(RETIRED_AMPERSAND.test(hardcode)).toBe(true)
    }
    // The ampersand written out, which is how the retired name comes back from
    // memory. Capitals at both ends are what carry it, so the prose phrase and
    // the sentence-initial casing of it both have to miss — and so does the
    // current name, or this guard fails on brand.ts itself.
    for (const hardcode of ['On and On', 'On And On', 'On&nbsp;and On']) {
      expect(RETIRED_SPELLED_OUT.test(hardcode)).toBe(true)
    }
    for (const prose of ['on and on', 'On and on', BRAND_NAME]) {
      expect(RETIRED_SPELLED_OUT.test(prose)).toBe(false)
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
    expect(BRAND_NAME).toBe('onandon')
    // Lowercase in every position is the name (VEN-1104), so the constant is
    // what every surface interpolates and nothing sentence-cases it on the
    // way out. Pinned as its own assertion: the equality above would also
    // pass if someone "fixed" the capital and updated it to match, and this
    // says which of the two is the typo.
    expect(BRAND_NAME).toBe(BRAND_NAME.toLowerCase())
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
    // the prefix check above.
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
    expect(BRAND_SLUG).toBe('onandon')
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
