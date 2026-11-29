import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import {
  importedSpecifiers,
  parse,
  parseText,
} from '@onandon/events-core/test/source-scan'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// The platform lives in `src/deploy/` and nowhere else, so moving hosts costs one directory.

const SRC = resolve(import.meta.dirname, '..')
const DEPLOY = resolve(SRC, 'deploy')
const PACKAGE_DIR = resolve(SRC, '..')

/** No adapter among them, which is what makes `src/deploy/` deletable. */
const PORTABLE_ENTRIES = [
  'entry.migrate.ts',
  'entry.bundle.ts',
  'entry.node.ts',
]

const ADAPTERS = readdirSync(DEPLOY, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)

function sourcesUnder(dir: string): Array<string> {
  const out: Array<string> = []
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.ts')) out.push(path)
    }
  }
  walk(dir)
  return out.filter((path) => {
    const name = relative(dir, path)
    return !name.endsWith('.test.ts') && !name.startsWith(`test${sep}`)
  })
}

function resolveLocal(from: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) return undefined
  return resolve(from, '..', specifier)
}

function reachableFrom(entry: string): Array<string> {
  const seen = new Set<string>()
  const queue = [entry]
  while (queue.length > 0) {
    const file = queue.pop()
    if (file === undefined || seen.has(file)) continue
    seen.add(file)
    for (const specifier of importedSpecifiers(parse(file))) {
      const local = resolveLocal(file, specifier)
      if (local !== undefined) queue.push(local)
    }
  }
  return [...seen]
}

/** Comments are excluded: one saying "not Vercel" is no coupling. */
function platformMentions(source: ts.SourceFile): Array<string> {
  const found = new Set<string>()
  const patterns = ADAPTERS.map((name) => new RegExp(name, 'i'))
  const walk = (node: ts.Node) => {
    const named =
      ts.isIdentifier(node) ||
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    if (named && patterns.some((pattern) => pattern.test(node.text))) {
      found.add(node.text)
    }
    node.forEachChild(walk)
  }
  walk(source)
  return [...found]
}

describe('what the adapters are', () => {
  it('has one per platform, and each is a directory under deploy/', () => {
    expect(ADAPTERS).toEqual(['vercel'])
  })

  it('has sources to check, so a bad walk cannot pass this vacuously', () => {
    expect(sourcesUnder(SRC).length).toBeGreaterThan(20)
    expect(sourcesUnder(DEPLOY).length).toBeGreaterThan(1)
  })
})

describe('the service without its adapters', () => {
  for (const entry of PORTABLE_ENTRIES) {
    it(`${entry} reaches nothing under deploy/`, () => {
      const offenders = reachableFrom(resolve(SRC, entry))
        .filter((file) => file.startsWith(`${DEPLOY}${sep}`))
        .map((file) => relative(SRC, file))

      expect(offenders).toEqual([])
    })
  }

  it('is reached by the adapter, which is the direction that is allowed', () => {
    expect(reachableFrom(resolve(DEPLOY, 'vercel/entry.ts'))).toContain(
      resolve(SRC, 'app.ts'),
    )
  })

  it('names no platform outside deploy/', () => {
    const offenders = sourcesUnder(SRC)
      .filter((file) => !file.startsWith(`${DEPLOY}${sep}`))
      .flatMap((file) =>
        platformMentions(parse(file)).map(
          (mention) => `${relative(SRC, file)}: ${mention}`,
        ),
      )

    expect(offenders).toEqual([])
  })

  it('catches the mentions that matter, so the scan above is not vacuous', () => {
    expect(
      platformMentions(parseText("const env = process.env.VERCEL_ENV ?? ''")),
    ).toEqual(['VERCEL_ENV'])
    expect(
      platformMentions(parseText("import { handle } from 'hono/vercel'")),
    ).toEqual(['hono/vercel'])
    expect(
      platformMentions(parse(resolve(DEPLOY, 'vercel/build.ts'))).length,
    ).toBeGreaterThan(0)
  })
})

describe('what a host has to run', () => {
  const manifest = JSON.parse(
    readFileSync(resolve(PACKAGE_DIR, 'package.json'), 'utf8'),
  ) as {
    scripts?: Record<string, string>
    dependencies?: Record<string, string>
  }

  it('builds and starts with scripts that touch no adapter', () => {
    const scripts = manifest.scripts ?? {}

    expect(scripts.bundle).toBe('node src/entry.bundle.ts')
    expect(scripts.start).toBe('node src/entry.node.ts')
    expect(
      Object.values(scripts).filter((script) => script.includes('deploy/')),
    ).toEqual([])
  })

  it('depends on no platform package at runtime', () => {
    expect(
      Object.keys(manifest.dependencies ?? {}).filter((name) =>
        ADAPTERS.some((platform) => name.toLowerCase().includes(platform)),
      ),
    ).toEqual([])
  })
})
