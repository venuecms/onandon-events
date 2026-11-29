import { mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { build } from 'esbuild'
import { PACKAGE_DIR } from './paths.ts'
import type { BuildOptions } from 'esbuild'

// One self-contained file that listens on `$PORT`: no node_modules beside it and nothing for a
// platform to detect, trace or compile. `src/deploy/` is the only thing a platform swaps.

export const SERVER_ENTRY = 'src/entry.node.ts'

export const DIST_DIRECTORY = 'dist'
export const SERVER_BUNDLE = `${DIST_DIRECTORY}/server.mjs`

/** Not minified, names kept: the emit is the only place a production stack trace can be read. */
export function bundleOptions(options: {
  readonly entry: string
  readonly outfile: string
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
    // ESM has no `require`, and `@redis/client` requires `node:crypto` at import time; without this
    // the bundle dies on its first boot.
    banner: {
      js: [
        "import { createRequire as __createRequire } from 'node:module'",
        'const require = __createRequire(import.meta.url)',
      ].join('\n'),
    },
    logLimit: 0,
    logLevel: 'warning',
  }
}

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
