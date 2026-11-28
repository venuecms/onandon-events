import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from './workspace-layout'

// Vercel deploys apps/api as a zero-config Node function, so @vercel/node —
// not `pnpm typecheck` — is what compiles `api/[[...route]].ts` and
// everything it imports. It does that through a vendored ts-node, and that
// fork reads the tsconfig *unresolved*: its `fixConfig` sees only the
// options the file itself declares. Two things follow, and neither is
// visible from a build log that still ends in Ready.
//
// If the own config names no `module`, the fork writes
// `module: NodeNext`, `moduleResolution: NodeNext`, `strict: false` into it —
// and an own option outranks every option inherited through `extends`, so
// tsconfig.base.json's settings are discarded and the compile reports
// dozens of errors this repo does not have.
//
// And the fork forces `noEmit: false` to get JavaScript out. The sources
// import each other by their real `.ts` paths, which only survive emit if
// `rewriteRelativeImportExtensions` rewrites them: @vercel/node renames the
// emitted files to `.js`, so an unrewritten `from './app.ts'` is a function
// that cannot load at all.
const LOADED_BY_THE_FUNCTION = [
  'apps/api/api',
  'apps/api/src',
  'packages/core/src',
  'packages/contracts/src',
]

const API_TSCONFIG = resolve(REPO_ROOT, 'apps/api/tsconfig.json')

/** @vercel/node's `TS_NODE_COMPILER_OPTIONS`, forced over the own config. */
const FORCED_BY_VERCEL = {
  sourceMap: true,
  inlineSourceMap: false,
  inlineSources: true,
  declaration: false,
  noEmit: false,
  outDir: '$$ts-node$$',
}

/**
 * What @vercel/node hands the compiler for a tsconfig: its raw JSON, its own
 * forced options, then `fixConfig`'s defaults for whatever the file itself
 * left unsaid. `rawConfig` is a parameter so a control can show what the
 * omission costs.
 */
function vercelCompilerOptions(rawConfig: unknown): ts.CompilerOptions {
  const config = structuredClone(rawConfig) as {
    compilerOptions?: Record<string, unknown>
  }
  const options = { ...config.compilerOptions, ...FORCED_BY_VERCEL } as Record<
    string,
    unknown
  >
  if (options.target === undefined) options.target = 'ES2021'
  if (options.esModuleInterop === undefined) options.esModuleInterop = true
  if (options.module === undefined) {
    options.module = 'NodeNext'
    options.moduleResolution = 'NodeNext'
    options.strict = false
  }
  return ts.parseJsonConfigFileContent(
    { ...config, compilerOptions: options, files: [], include: [] },
    ts.sys,
    resolve(REPO_ROOT, 'apps/api'),
    undefined,
    API_TSCONFIG,
  ).options
}

function rawApiConfig(): unknown {
  const read = ts.readConfigFile(API_TSCONFIG, ts.sys.readFile)
  expect(read.error).toBeUndefined()
  return read.config as unknown
}

function sourcesUnder(dir: string): Array<string> {
  const root = join(REPO_ROOT, dir)
  const out: Array<string> = []
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.ts')) out.push(path)
    }
  }
  walk(root)
  // Tests and their fixtures run under vitest, which never ships.
  return out.filter((path) => {
    const name = relative(root, path)
    return !name.endsWith('.test.ts') && !name.startsWith(`test${sep}`)
  })
}

/** Relative specifiers still ending in `.ts` after @vercel/node's emit. */
function unrewrittenSpecifiers(
  path: string,
  options: ts.CompilerOptions,
): Array<string> {
  const emitted = ts.transpileModule(readFileSync(path, 'utf8'), {
    fileName: path,
    compilerOptions: options,
  }).outputText
  // Quoted, not `from`-anchored: the injected `module: NodeNext` makes
  // transpileModule emit `require()` instead, and an unrewritten specifier
  // is just as dead there.
  return [...emitted.matchAll(/(['"])(\.[^'"]*\.ts)\1/g)].map(
    (match) => match[2],
  )
}

describe('what Vercel compiles apps/api with', () => {
  it('keeps the options tsconfig.base.json sets', () => {
    const options = vercelCompilerOptions(rawApiConfig())

    expect(options.strict).toBe(true)
    expect(options.module).toBe(ts.ModuleKind.ESNext)
    expect(options.moduleResolution).toBe(ts.ModuleResolutionKind.Bundler)
  })

  it('loses them when the own config names no module, so this is not vacuous', () => {
    const options = vercelCompilerOptions({
      extends: '../../tsconfig.base.json',
    })

    expect(options.strict).toBe(false)
    expect(options.module).toBe(ts.ModuleKind.NodeNext)
  })

  it('rewrites the relative .ts imports the function loads by', () => {
    const options = vercelCompilerOptions(rawApiConfig())
    const offenders = LOADED_BY_THE_FUNCTION.flatMap(sourcesUnder)
      .filter((path) => unrewrittenSpecifiers(path, options).length > 0)
      .map((path) => relative(REPO_ROOT, path))

    expect(offenders).toEqual([])
  })

  it('has sources to check, so a bad walk cannot pass this vacuously', () => {
    expect(LOADED_BY_THE_FUNCTION.flatMap(sourcesUnder).length).toBeGreaterThan(
      50,
    )
  })

  it('leaves them alone without the rewrite, so the rewrite is what does it', () => {
    const entry = resolve(REPO_ROOT, 'apps/api/api/[[...route]].ts')
    const options = vercelCompilerOptions(rawApiConfig())

    expect(
      unrewrittenSpecifiers(entry, {
        ...options,
        rewriteRelativeImportExtensions: false,
      }),
    ).not.toEqual([])
  })
})
