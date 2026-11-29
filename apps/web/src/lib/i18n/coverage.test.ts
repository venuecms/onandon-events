// Usage and hardcoded-copy guards, through the TypeScript parser rather than
// text: either alone is satisfiable by doing nothing.

import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { en } from './messages'
import { CORE_SRC, eachNode, parse, sourceFiles, SRC } from '#/test/source-scan'
import { join, relative } from 'node:path'
import type { MessageKey } from './messages'

const KEYS = Object.keys(en) as MessageKey[]

function isCatalog(path: string): boolean {
  return path.includes('/lib/i18n/messages/')
}

type Offender = { where: string; text: string }

/** Core too: a starter pack's `titleKey` is core's and travels through data. */
function literalsOutsideCatalogs(): Set<string> {
  const out = new Set<string>()
  for (const path of [...sourceFiles(), ...sourceFiles(CORE_SRC)]) {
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

// Separators never reach three letters; the shortest real label ("Map") does.
const HAS_WORD = /[A-Za-z]{3}/

// Attributes a viewer hears or reads; `alt=""` has no word in it.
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

// Matched exactly, so a near-copy still has to be justified here.
const NOT_COPY = new Set([
  // Brand names; this site's own name comes from lib/brand.ts.
  'Bluesky',
  'Google Calendar',
  'iCal',
  'RSS',
  'AT Protocol',
  'Tanstack Query',
  'Tanstack Router',
  'TanStack Router Devtools',
  'TanStack Query Devtools',
  'handle.bsky.social',
  // Keyboards in all five languages print "Esc".
  'Esc',
])

/** Every token lowercase-and-punctuation, with no sentence punctuation. */
function isClassLike(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed === '') return false
  // The mark has to end a word, or `gap-1.5` reads as prose.
  if (/[.?!…,;](\s|$)/.test(trimmed)) return false
  return trimmed.split(/\s+/).every((token) => CLASS_TOKEN.test(token))
}

const CLASS_TOKEN = /^[a-z0-9:_\-/[\]().%#*&>!'"=+~,$]+$/

function enclosingAttribute(node: ts.Node): ts.JsxAttribute | undefined {
  const parentOf = (n: ts.Node): ts.Node | undefined => n.parent
  let current = parentOf(node)
  while (current) {
    if (ts.isJsxAttribute(current)) return current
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

function isCopy(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed === '') return false
  if (NOT_COPY.has(trimmed)) return false
  // A key stored in place of words; keys are dotted identifiers, so this can't excuse a sentence.
  if ((KEYS as string[]).includes(trimmed)) return false
  return HAS_WORD.test(trimmed)
}

/** Wants two words: a lone literal in a module is usually an identifier. */
function isCopyPhrase(text: string): boolean {
  const trimmed = text.trim()
  if (!/\s/.test(trimmed)) return false
  if (trimmed.startsWith('/') || trimmed.includes('://')) return false
  return isCopy(trimmed)
}

/** JSX text, spoken attributes, and any other literal that reads like a sentence. */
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
      // Bare literals only; a `{…}` expression may be a `t(…)` call.
      if (ts.isStringLiteral(value) && isCopy(value.text)) add(node, value.text)
      return
    }
    if (
      !ts.isStringLiteral(node) &&
      !ts.isNoSubstitutionTemplateLiteral(node)
    ) {
      return
    }
    const { parent } = node
    if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) return
    if (ts.isPropertyAssignment(parent) && parent.name === node) return
    if (enclosingAttribute(node) !== undefined) return
    if (isClassLike(node.text)) return
    if (isCopyPhrase(node.text)) add(node, node.text)
  })
  return out
}

/** Tag names plus the text of every `{…}` child, so `{children}` is covered too. */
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

describe('i18n coverage', () => {
  it('renders every copy-bearing shell child inside the provider', () => {
    const inside = insideLocaleProvider(join(SRC, 'routes', '__root.tsx'))
    for (const child of ['children', 'SmashMode']) {
      expect([...inside]).toContain(child)
    }
  })

  it('asks for every key it translates', () => {
    const literals = literalsOutsideCatalogs()
    const unused = KEYS.filter((key) => !literals.has(key))
    expect(unused).toEqual([])
  })

  it('has no hardcoded copy on a rendered surface', () => {
    const surfaces = sourceFiles().filter((path) => {
      const where = relative(SRC, path)
      return (
        (where.startsWith('components/') || where.startsWith('routes/')) &&
        !where.startsWith('routes/api/') &&
        !where.startsWith('routes/oauth.')
      )
    })
    const offenders = surfaces.flatMap(copyIn)
    expect(offenders.map((o) => `${o.where}  ${o.text}`)).toEqual([])
  })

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
