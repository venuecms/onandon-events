// Catalog parity (messages/parity.test.ts) only checks the five catalogs
// against each other. These are the other half of the contract: that the app
// asks for the copy it translated, and that no surface answers in a language
// the viewer didn't choose. Deliberately a pair — either alone is satisfiable
// by doing nothing (delete the key, or never add it).
//
// Both read the source through the TypeScript parser (#/test/source-scan), not
// as text. An earlier text-scanning revision reported 272 candidates, half of
// them SQL fragments and analytics event names.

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

/** Every string literal in the app's own source, catalogs excluded. */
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

// Three or more letters in a row: separators (`·`, `—`, `/`, an ellipsis)
// never reach three, the shortest real label ("Map", "RSS") does.
const HAS_WORD = /[A-Za-z]{3}/

// The attributes a viewer is read, as opposed to the ones a browser or a test
// consumes. An informative `alt` is copy; `alt=""` has no word in it.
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

// Literals that are legitimately English on every surface. Matched exactly, so
// a near-copy still has to be justified here rather than inherit the exemption.
const NOT_COPY = new Set([
  // Product and brand names, written the same in every language. This site's
  // own name comes from lib/brand.ts, which the catalog interpolates as
  // `{brand}`.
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
  // A key's own legend: keyboards sold for all five languages print "Esc", so
  // translating it would name a key the viewer does not have.
  'Esc',
])

/**
 * Whether a string reads as CSS class text rather than prose.
 *
 * Every token lowercase-and-punctuation with no sentence punctuation. Not a
 * list of Tailwind prefixes, which would need updating per utility.
 */
function isClassLike(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed === '') return false
  // The mark has to *end a word*. A bare `.` anywhere would read `gap-1.5` and
  // `text-[0.9em]` as prose.
  if (/[.?!…,;](\s|$)/.test(trimmed)) return false
  return trimmed.split(/\s+/).every((token) => CLASS_TOKEN.test(token))
}

// Lowercase, digits, and the punctuation Tailwind's arbitrary-value and variant
// syntax uses. `=` is for `data-[status=active]:…`. No uppercase, which is most
// of what separates a class list from a sentence.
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
  // `label="skeleton.events"` is a component storing what to translate rather
  // than the words. Keys are dotted identifiers, so this cannot excuse a
  // sentence.
  if ((KEYS as string[]).includes(trimmed)) return false
  return HAS_WORD.test(trimmed)
}

/**
 * Whether a string literal *outside* JSX is copy. Stricter than `isCopy`: it
 * wants two words, because a lone literal in a module is more often an
 * identifier that happens to be a word (`'Escape'`, `'nearMe'`, a route path).
 *
 * The cost is that a one-word label in a variable — `{ label: 'Going' }` — is
 * missed; the usage guard is the backstop.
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
 * The third case matters because copy that never had a key leaves no trace in
 * the usage guard. Four surfaces passed green without it: `cityFilterLabel`'s
 * "Near Me"/"Anywhere", RsvpMenu's status labels, and the failure messages in
 * useSaveToggle and useLocateMe.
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
      // Bare literals only. A `{…}` expression may well be a `t(…)` call, and
      // following it is the resolution problem source-scan declines to solve.
      if (ts.isStringLiteral(value) && isCopy(value.text)) add(node, value.text)
      return
    }
    // Any other literal. The contexts skipped below hold literals that are
    // structurally not copy:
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
    // A JSX attribute this file does not consider spoken — `className`,
    // `role`, `rel`. The spoken ones were handled above.
    if (enclosingAttribute(node) !== undefined) return
    // Class text outside an attribute: the module-level class constants this
    // codebase keeps at the top of its components.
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
  // Neither guard below can see this: a component outside LocaleProvider reads
  // the default locale and renders English silently, for itself alone.
  // Asserted by name rather than by rendering the shell, which would want a
  // router, a query client and a document.
  it('renders every copy-bearing shell child inside the provider', () => {
    const inside = insideLocaleProvider(join(SRC, 'routes', '__root.tsx'))
    // `children` is the matched route. SmashMode is the overlay that was
    // outside and rendered English.
    for (const child of ['children', 'SmashMode']) {
      expect([...inside]).toContain(child)
    }
  })

  // A key nothing asks for is usually the fingerprint of hardcoded copy: the
  // English is still on the page, a few lines from the call that should have
  // replaced it.
  it('asks for every key it translates', () => {
    const literals = literalsOutsideCatalogs()
    const unused = KEYS.filter((key) => !literals.has(key))
    expect(unused).toEqual([])
  })

  // The converse. Scoped to components and routes: everything under lib/
  // reaches the page through one of these, and its server-only half (SQL,
  // Redis keys, thrown errors) is full of English that must stay English.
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
    // worth.
    const offenders = surfaces.flatMap(copyIn)
    expect(offenders.map((o) => `${o.where}  ${o.text}`)).toEqual([])
  })

  // `isCopy` is the whole judgement above: a version answering `false` too
  // readily would make both tests vacuous while staying green.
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

  // The two predicates the literal sweep rests on, for the same reason.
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
      // Only *not* mistaken for classes because of the capital, which is why
      // isClassLike is consulted outside JSX only.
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
