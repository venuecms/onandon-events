import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import {
  importedSpecifiers,
  parse,
  parseText,
} from '@onandon/events-core/test/source-scan'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// Which platform this service runs on is a property of `src/deploy/` and of
// nothing else. The service itself is a Hono app behind `node dist/server.mjs`
// — a container, a VM, Fly, Railway, Render, Cloud Run — and moving it is
// meant to cost one directory, not an audit. That only stays true if it is
// checked: a platform's variable read "just here" in a build step, or an
// adapter imported for one helper, is how a service acquires a host it cannot
// leave, and neither shows up in a review of the diff that did it.

const SRC = resolve(import.meta.dirname, '..')
const DEPLOY = resolve(SRC, 'deploy')
const PACKAGE_DIR = resolve(SRC, '..')

/**
 * Everything a host needs: apply the schema, write the server, run it. No
 * adapter is one of them, which is what makes `src/deploy/` deletable.
 */
const PORTABLE_ENTRIES = [
  'entry.migrate.ts',
  'entry.bundle.ts',
  'entry.node.ts',
]

/** Every platform with an adapter, by the directory holding it. */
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

/** Where a relative specifier points, with the `.ts` it is written with. */
function resolveLocal(from: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) return undefined
  return resolve(from, '..', specifier)
}

/** Every file reachable from an entry by a static or dynamic import. */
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

/**
 * Every way a platform's name can appear in code: an environment variable
 * (`process.env.VERCEL_ENV`, an identifier), an import, a path, a message.
 * Comments are left out, and deliberately — one saying "not Vercel" is the
 * opposite of a coupling.
 */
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

  // The positive control for the walk above: the adapter's own entry does
  // reach the app, so a walk that found nothing would have failed here first.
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

  // The adapter is configuration and a build step, never a runtime
  // dependency: a package named for one platform in `dependencies` is a
  // rewrite rather than a deletion when the platform changes.
  it('depends on no platform package at runtime', () => {
    expect(
      Object.keys(manifest.dependencies ?? {}).filter((name) =>
        ADAPTERS.some((platform) => name.toLowerCase().includes(platform)),
      ),
    ).toEqual([])
  })
})
