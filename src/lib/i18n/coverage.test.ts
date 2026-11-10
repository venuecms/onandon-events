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
import { join, relative } from 'node:path'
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

/**
 * Whether a string reads as CSS class text rather than prose.
 *
 * Every token lowercase-and-punctuation, with no sentence punctuation
 * anywhere: `flex items-center gap-1.5` passes, `show more` does too (which is
 * why this is only consulted outside JSX, where copy that short does not
 * live), and `Could not save your RSVP. Try again.` does not — it has capitals
 * and a full stop. Deliberately not a list of Tailwind prefixes, which would
 * need updating whenever a utility is added.
 */
function isClassLike(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed === '') return false
  // Sentence punctuation means the mark *ends a word* — followed by a space or
  // at the end of the string. Matching a bare `.` anywhere would read
  // `gap-1.5`, `py-0.5` and `text-[0.9em]` as prose, which is how four of this
  // codebase's class constants first registered.
  if (/[.?!…,;](\s|$)/.test(trimmed)) return false
  return trimmed.split(/\s+/).every((token) => CLASS_TOKEN.test(token))
}

// A single class token: lowercase, digits, and the punctuation Tailwind's
// arbitrary-value and variant syntax uses. `=` is in there for
// `data-[status=active]:…` and `[&_svg:not([class*='size-'])]:…`, which are
// the two shapes in this codebase that a charset without it misread as prose.
// No uppercase, which is most of what separates a class list from a sentence.
const CLASS_TOKEN = /^[a-z0-9:_\-/[\]().%#*&>!'"=+~,$]+$/

/** The JSX attribute a node sits inside, if any. */
function enclosingAttribute(node: ts.Node): ts.JsxAttribute | undefined {
  const parentOf = (n: ts.Node): ts.Node | undefined => n.parent
  let current = parentOf(node)
  while (current) {
    if (ts.isJsxAttribute(current)) return current
    // Stop at the element: past it we are in the surrounding component, and a
    // literal there is not in an attribute at all.
    if (
      ts.isJsxOpeningElement(current) ||
      ts.isJsxSelfClosingElement(current)
    ) {
      return undefined
    }
    current = parentOf(current)
  }
  return undefined
}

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
 * Whether a string literal *outside* JSX is copy.
 *
 * Stricter than `isCopy` in one way: it wants at least two words. In JSX text
 * or a spoken attribute a single word is certainly rendered, so "Lineup" and
 * "Map" count there — but an arbitrary literal in a module is far more often
 * an identifier that happens to be a word (`'Escape'`, `'ArrowDown'`,
 * `'nearMe'`, `'image/svg+xml'`, a route path), and flagging those made the
 * first version of this check unusable.
 *
 * The cost is the honest limit of this guard: a one-word label stored in a
 * variable — an `{ label: 'Going' }` in an options array — is not caught. The
 * usage guard is the backstop there, since such a label almost always sits
 * beside others that are phrases.
 */
function isCopyPhrase(text: string): boolean {
  const trimmed = text.trim()
  if (!/\s/.test(trimmed)) return false
  // A URL or path with a space in it is still not copy.
  if (trimmed.startsWith('/') || trimmed.includes('://')) return false
  return isCopy(trimmed)
}

/**
 * The copy under `path`: JSX text, spoken attributes, and any other string
 * literal that reads like a sentence.
 *
 * The third case is the one review had to add. An earlier revision read JSX
 * text and attributes only, and claimed in this comment that the usage guard
 * below covered "copy that reaches the page through a variable" — it does not.
 * An unused key is evidence of hardcoded copy, but copy that never had a key
 * leaves no trace there at all, so four surfaces passed green with English in
 * them: `cityFilterLabel`'s "Near Me"/"Anywhere", RsvpMenu's three status
 * labels, and the two failure messages in useSaveToggle and useLocateMe.
 *
 * So every string literal counts now, with the non-copy ones named in
 * NOT_COPY. The false-positive risk is real — a component's literals are also
 * class names, query keys, analytics events and URLs — but `isCopy` wants
 * three consecutive letters *and* survives the exemption list, and in practice
 * the ones that reach it are analytics event names, which read like prose
 * because they are written as prose.
 */
function copyIn(path: string): Offender[] {
  const source = parse(path)
  const where = relative(SRC, path)
  const out: Offender[] = []
  const at = (node: ts.Node) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
    return `${where}:${line + 1}`
  }
  const add = (node: ts.Node, text: string) => {
    out.push({ where: at(node), text: text.trim() })
  }

  eachNode(source, (node) => {
    if (ts.isJsxText(node)) {
      if (isCopy(node.text)) add(node, node.text)
      return
    }
    if (ts.isJsxAttribute(node)) {
      if (!SPOKEN_ATTRIBUTES.has(node.name.getText())) return
      const value = node.initializer
      if (!value) return
      // `aria-label="Lineup"` — a bare literal. A `{…}` expression is left
      // alone: it may well be a `t(…)` call already, and following it is the
      // resolution problem #/test/source-scan declines to solve.
      if (ts.isStringLiteral(value) && isCopy(value.text)) add(node, value.text)
      return
    }
    // Any other literal — a `const label = 'Near Me'`, a label inside an
    // options array, an error message handed to setState. Several contexts are
    // skipped first, because a literal in them is structurally not copy:
    if (
      !ts.isStringLiteral(node) &&
      !ts.isNoSubstitutionTemplateLiteral(node)
    ) {
      return
    }
    const { parent } = node
    // A module path, which can reach three letters without being prose.
    if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) return
    // A property *name*, which is an identifier that happens to be quoted.
    if (ts.isPropertyAssignment(parent) && parent.name === node) return
    // Anything inside a JSX attribute this file does not consider spoken —
    // `className`, `role`, `rel`, `type`, `loading`. The spoken ones were
    // handled above, so reaching here means it was one of the others.
    if (enclosingAttribute(node) !== undefined) return
    // Class text that is not in an attribute: the module-level `cn(...)`
    // constants this codebase keeps at the top of its components.
    if (isClassLike(node.text)) return
    if (isCopyPhrase(node.text)) add(node, node.text)
  })
  return out
}

/**
 * What `<LocaleProvider>` renders inside it, as the source names it: every
 * element's tag name, plus the text of every `{…}` child so `{children}` — the
 * page itself, and the bulk of the app's copy — can be asserted too.
 */
function insideLocaleProvider(path: string): Set<string> {
  const out = new Set<string>()
  eachNode(parse(path), (node) => {
    if (!ts.isJsxElement(node)) return
    if (node.openingElement.tagName.getText() !== 'LocaleProvider') return
    eachNode(node, (child) => {
      if (ts.isJsxOpeningElement(child) || ts.isJsxSelfClosingElement(child)) {
        out.add(child.tagName.getText())
      } else if (ts.isJsxExpression(child) && child.expression) {
        out.add(child.expression.getText())
      }
    })
  })
  return out
}

// ---------------------------------------------------------------------------

describe('i18n coverage', () => {
  // The shell's own invariant, and the one thing neither guard below can see:
  // a component rendered *outside* LocaleProvider reads the default locale and
  // renders English, silently and only for itself. SmashMode did exactly that
  // — its overlay's "Stop smashing" button sat beside a translated menu row
  // and stayed English in every language.
  //
  // Asserted by name rather than by rendering the shell, which would want a
  // router, a query client and a document. What matters is the nesting, and
  // that is a property of the source.
  it('renders every copy-bearing shell child inside the provider', () => {
    const inside = insideLocaleProvider(join(SRC, 'routes', '__root.tsx'))
    // `children` is the matched route — every page's copy. SmashMode is the
    // overlay that was outside and rendered English.
    for (const child of ['children', 'SmashMode']) {
      expect([...inside]).toContain(child)
    }
  })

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

  // The two predicates the literal sweep rests on. Both exist to keep that
  // sweep usable, and a version of either that answered "not copy" too readily
  // would make it vacuous — which is exactly how the four surfaces review
  // found got through the first revision of this file.
  describe('isClassLike', () => {
    it('reads this codebase’s real class constants as classes', () => {
      expect(isClassLike('flex flex-col gap-1.5 p-4')).toBe(true)
      expect(
        isClassLike('rounded-none bg-secondary px-1 py-0.5 text-[0.9em]'),
      ).toBe(true)
      expect(
        isClassLike(
          'data-[status=active]:text-foreground hover:text-foreground',
        ),
      ).toBe(true)
      expect(isClassLike("[&_svg:not([class*='size-'])]:size-4 shrink-0")).toBe(
        true,
      )
    })

    it('does not read a sentence as classes', () => {
      expect(isClassLike('Could not save your RSVP. Try again.')).toBe(false)
      expect(isClassLike('Near Me')).toBe(false)
      // Lowercase and unpunctuated, so it is only *not* mistaken for classes
      // because of the capital — which is why isClassLike is consulted
      // outside JSX only, where copy this short does not live.
      expect(isClassLike('Show more')).toBe(false)
    })
  })

  describe('isCopyPhrase', () => {
    it('catches copy stored in a variable', () => {
      expect(isCopyPhrase('Near Me')).toBe(true)
      expect(isCopyPhrase("Can't go")).toBe(true)
      expect(isCopyPhrase('Location is not available in this browser.')).toBe(
        true,
      )
    })

    it('leaves identifiers, key names and paths alone', () => {
      expect(isCopyPhrase('Escape')).toBe(false)
      expect(isCopyPhrase('ArrowDown')).toBe(false)
      expect(isCopyPhrase('nearMe')).toBe(false)
      expect(isCopyPhrase('image/svg+xml')).toBe(false)
      expect(isCopyPhrase('/events/$did/$rkey')).toBe(false)
      expect(isCopyPhrase('https://bsky.app/ and more')).toBe(false)
    })
  })
})
