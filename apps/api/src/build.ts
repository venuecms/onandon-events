import { mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { build } from 'esbuild'
import { PACKAGE_DIR } from './paths.ts'
import type { BuildOptions } from 'esbuild'

// What this service deploys: one file that listens on `$PORT`, with no
// `node_modules` beside it and nothing for a platform to detect, trace or
// compile. A host needs Node and this file.
//
// Written by this project rather than derived from the source tree by whoever
// is hosting it, because the alternative is a different build per platform.
// Vercel's zero-config Node builder compiled `api/*.ts` with a vendored
// ts-node that reads a tsconfig without resolving `extends` and resolves
// `node_modules` without `realpath`; against a pnpm workspace it type-checked
// this service with the wrong options and a third of the dependency graph
// missing — 83 `error TS` lines per deployment, none of them real, printed
// without failing the build. One genuinely fatal emit bug had already hidden
// in that noise. The only TypeScript involved now is ours, read by esbuild,
// and `src/deploy/` is the only thing a platform swaps.

/** The portable server, bundled and run with `node dist/server.mjs`. */
export const SERVER_ENTRY = 'src/entry.node.ts'

export const DIST_DIRECTORY = 'dist'
export const SERVER_BUNDLE = `${DIST_DIRECTORY}/server.mjs`

/**
 * How anything in this service is bundled, platform adapters included: one
 * file, everything inlined (no `external`), not minified and with names kept,
 * because the emit is the only place a production stack trace can be read.
 */
export function bundleOptions(options: {
  readonly entry: string
  readonly outfile: string
  /** An esbuild `node<major>`, from whatever will run the bundle. */
  readonly target: string
}): BuildOptions {
  return {
    entryPoints: [options.entry],
    outfile: options.outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: options.target,
    keepNames: true,
    minify: false,
    // esbuild's CommonJS shim defers to a `require` if the module has one and
    // throws `Dynamic require of "x" is not supported` if it does not, and ESM
    // has none: `@redis/client` loads `node:crypto` that way, at import time,
    // so without this the process dies on its first boot rather than on the
    // path that needed it.
    banner: {
      js: [
        "import { createRequire as __createRequire } from 'node:module'",
        'const require = __createRequire(import.meta.url)',
      ].join('\n'),
    },
    // Every warning, not the first ten: this log is the only report on what
    // the service is made of.
    logLimit: 0,
    logLevel: 'warning',
  }
}

/** The esbuild target for the Node running the bundle, from `node --version`. */
export function esbuildTarget(nodeVersion: string = process.version): string {
  const major = Number.parseInt(nodeVersion.replace(/^v/, ''), 10)
  if (!Number.isInteger(major)) {
    throw new Error(`cannot read a Node major version from ${nodeVersion}`)
  }
  return `node${major}`
}

export interface BundleOptions {
  readonly packageDir?: string
  readonly outfile?: string
  readonly entry?: string
  readonly target?: string
}

export interface BundleReport {
  readonly outfile: string
  readonly target: string
  readonly bytes: number
}

/** Write one runnable file, replacing whatever an earlier build left. */
export async function bundle(
  options: BundleOptions = {},
): Promise<BundleReport> {
  const packageDir = options.packageDir ?? PACKAGE_DIR
  const outfile = resolve(packageDir, options.outfile ?? SERVER_BUNDLE)
  const target = options.target ?? esbuildTarget()

  rmSync(outfile, { force: true })
  mkdirSync(dirname(outfile), { recursive: true })
  await build(
    bundleOptions({
      entry: resolve(packageDir, options.entry ?? SERVER_ENTRY),
      outfile,
      target,
    }),
  )
  return { outfile, target, bytes: statSync(outfile).size }
}
