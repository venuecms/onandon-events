// VEN-1096 follow-up: the catalogs shipped complete and almost nothing read
// them. The first pass wrote 205 keys, wired the nav, the footer and the
// loading labels, and left the other 155 sitting in five languages while every
// body surface went on rendering its own English literal — so a Swedish viewer
// got Swedish chrome around an English page, which is the one outcome worse
// than no translation at all, because it looks finished.
//
// Catalog parity (messages/parity.test.ts) could not see it: all five catalogs
// agreed with each other perfectly. What was missing is the other half of the
// contract — that the app actually *asks* for the copy it translated, and that
// no surface answers a viewer in a language the catalog didn't choose. These
// are the two guards for that, and they are deliberately a pair: either one
// alone is satisfiable by doing nothing (delete the key, or never add it).
//
// Both read this app's source through the TypeScript parser (#/test/source-scan)
// rather than scanning text, for the reasons that module's header lists — a
// `//` comment whose apostrophe swallows a component, a `</>` popping the wrong
// element. An earlier revision of this file did scan text and reported 272
// candidates, roughly half of them SQL fragments and analytics event names.

import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { en } from './messages'
import { eachNode, parse, sourceFiles, SRC } from '#/test/source-scan'
import { relative } from 'node:path'
import type { MessageKey } from './messages'

const KEYS = Object.keys(en) as MessageKey[]

// The catalogs themselves, which hold every key by definition, and this file.
function isCatalog(path: string): boolean {
  return path.includes('/lib/i18n/messages/')
}

type Offender = { where: string; text: string }

/**
 * Every string literal in the app's own source, with the catalogs excluded.
 *
 * Template heads and spans are read too: a key is never built by
 * interpolation today, but a literal in a template is still a literal the
 * usage guard below should see rather than silently miss.
 */
function literalsOutsideCatalogs(): Set<string> {
  const out = new Set<string>()
  for (const path of sourceFiles()) {
    if (isCatalog(path)) continue
    eachNode(parse(path), (node) => {
      if (
        ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node)
      ) {
        out.add(node.text)
      }
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// What counts as copy

// Three or more letters in a row. Tight on purpose: JSX text that is
// legitimately not copy is punctuation and separators — `·`, `—`, `/`, `:`,
// `(`, `)`, an ellipsis, a bullet — and none of those reach three letters,
// while the shortest real label on any surface ("Map", "RSS", "Saved") does.
const HAS_WORD = /[A-Za-z]{3}/

// The attributes a viewer is read, as opposed to the ones a browser or a test
// consumes. `alt` is here because an informative alt is copy; `alt=""` on a
// decorative image has no word in it and so never registers.
const SPOKEN_ATTRIBUTES = new Set([
  'aria-label',
  'aria-description',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'placeholder',
  'title',
  'alt',
  'label',
])

// Literals that are legitimately English on every surface, each with the
// reason it is not a translation. Matched exactly, so a near-copy of one of
// these still has to be justified here rather than inheriting the exemption.
const NOT_COPY = new Set([
  // Product and brand names, written the same in every language. The site's
  // own name comes from lib/brand.ts, which the catalog interpolates as
  // `{brand}` rather than translating.
  'Venue Events',
  'Venue',
  'Bluesky',
  'Google Calendar',
  'iCal',
  'RSS',
  'AT Protocol',
  'Tanstack Query',
  'Tanstack Router',
  // The dev-tools panel labels, which ship only in development.
  'TanStack Router Devtools',
  'TanStack Query Devtools',
  // A handle example, which is a literal string a viewer types, not prose.
  'handle.bsky.social',
  // A keyboard key's own legend, not a word. Keyboards sold for all five of
  // these languages print "Esc" on the key, so translating it would name a key
  // the viewer does not have. (Smash mode's overlay prints it beside "Stop
  // smashing", which *is* translated.)
  'Esc',
])

/** Whether a string is copy a viewer reads and therefore has to be translated. */
function isCopy(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed === '') return false
  if (NOT_COPY.has(trimmed)) return false
  // A message key is the opposite of hardcoded copy: `label="skeleton.events"`
  // is a component storing what to translate rather than the words. The keys
  // are dotted identifiers, so this can never excuse a sentence.
  if ((KEYS as string[]).includes(trimmed)) return false
  return HAS_WORD.test(trimmed)
}

/**
 * The JSX text nodes and spoken attributes under `path` that hold copy.
 *
 * JSX text only — an arbitrary string literal in a component is as likely to
 * be a class name, a query key, an analytics event or a URL, and the usage
 * guard below is what covers the copy that reaches the page through a
 * variable. What this catches is the direct case, which is every one of the
 * 155 keys the first pass left behind.
 */
function copyIn(path: string): Offender[] {
  const source = parse(path)
  const where = relative(SRC, path)
  const out: Offender[] = []
  const at = (node: ts.Node) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
    return `${where}:${line + 1}`
  }

  eachNode(source, (node) => {
    if (ts.isJsxText(node)) {
      if (isCopy(node.text)) out.push({ where: at(node), text: node.text.trim() })
      return
    }
    if (!ts.isJsxAttribute(node)) return
    if (!SPOKEN_ATTRIBUTES.has(node.name.getText())) return
    const value = node.initializer
    if (!value) return
    // `aria-label="Lineup"` — a bare literal. A `{…}` expression is left to
    // the usage guard: it may well be a `t(…)` call already, and following it
    // is the resolution problem #/test/source-scan declines to solve.
    if (ts.isStringLiteral(value) && isCopy(value.text)) {
      out.push({ where: at(node), text: value.text })
    }
  })
  return out
}

// ---------------------------------------------------------------------------

describe('i18n coverage', () => {
  // The guard for the half parity.test.ts cannot see. A key nothing asks for
  // is a key five languages carry the cost of and no viewer ever reads — and,
  // far worse, it is the fingerprint of exactly this bug: the copy is still on
  // the page, hardcoded, a few lines from the call that should have replaced
  // it.
  it('asks for every key it translates', () => {
    const literals = literalsOutsideCatalogs()
    const unused = KEYS.filter((key) => !literals.has(key))
    expect(unused).toEqual([])
  })

  // The converse: no surface answers in a language the viewer didn't choose.
  //
  // Scoped to the surfaces a viewer actually reads — components and routes.
  // Everything under lib/ reaches the page through one of these, and the
  // server-only half of it (SQL, Redis keys, `throw new Error('invalid did')`)
  // is full of English that must stay English.
  it('has no hardcoded copy on a rendered surface', () => {
    const surfaces = sourceFiles().filter((path) => {
      const where = relative(SRC, path)
      return (
        (where.startsWith('components/') || where.startsWith('routes/')) &&
        // The API and OAuth route handlers render no UI; they answer with a
        // feed body or a redirect.
        !where.startsWith('routes/api/') &&
        !where.startsWith('routes/oauth.')
      )
    })
    // Every offender at once rather than the first: this started at 155 keys'
    // worth, and a guard that reports one of them per run is a guard nobody
    // can act on.
    const offenders = surfaces.flatMap(copyIn)
    expect(offenders.map((o) => `${o.where}  ${o.text}`)).toEqual([])
  })

  // The guard guards itself: `isCopy` is the whole judgement above, and a
  // version of it that answered `false` too readily would make both tests
  // vacuous while staying green.
  describe('isCopy', () => {
    it('reads a label, a sentence and a short word as copy', () => {
      expect(isCopy('Lineup')).toBe(true)
      expect(isCopy('Map')).toBe(true)
      expect(isCopy('No events match these filters yet.')).toBe(true)
      expect(isCopy('\n          Nothing saved yet.\n        ')).toBe(true)
    })

    it('reads punctuation, separators and brand names as not copy', () => {
      expect(isCopy('')).toBe(false)
      expect(isCopy('\n   ')).toBe(false)
      expect(isCopy('…')).toBe(false)
      expect(isCopy(' — ')).toBe(false)
      expect(isCopy(' · ')).toBe(false)
      expect(isCopy('(')).toBe(false)
      expect(isCopy('Bluesky')).toBe(false)
      expect(isCopy('Google Calendar')).toBe(false)
    })
  })
})
