import {
  copyFileSync,
  mkdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parseCsvList } from '@onandon/events-core/config'
import { build } from 'esbuild'
import { bundleOptions, esbuildTarget } from '../../build.ts'
import { PACKAGE_DIR } from '../../paths.ts'

// `.vercel/output` is handed over as finished work: the platform detects and compiles nothing.
// https://vercel.com/docs/build-output-api/v3

export const OUTPUT_DIRECTORY = '.vercel/output'

/** `api`, so a request reaching it by the catch-all is reported under a path that exists. */
export const FUNCTION = 'api'

/** A second function over the same bundle, so `maxDuration` applies to the replay alone. */
export const CRON_FUNCTION = 'api/cron/replay'

/** Long enough for a replay from the ingest horizon, and the platform's ceiling. */
export const REPLAY_MAX_DURATION_SECONDS = 300

export const BUNDLE_ENTRY = 'src/deploy/vercel/entry.ts'

/** 20 is absent: the build command runs TypeScript under plain `node`, which needs 22. */
const NODE_RUNTIMES = [22, 24, 26] as const

export interface FunctionConfig {
  readonly runtime: string
  readonly handler: string
  readonly launcherType: 'Nodejs'
  /** Off: it parses the body before Hono can read it. */
  readonly shouldAddHelpers: false
  readonly supportsResponseStreaming: true
  readonly maxDuration?: number
  readonly regions?: readonly string[]
}

export interface BuildOutputConfig {
  readonly version: 3
  readonly routes: ReadonlyArray<
    | { readonly handle: 'filesystem' }
    | { readonly src: string; readonly dest: string }
  >
}

export interface BuildReport {
  readonly runtime: string
  readonly bundleBytes: number
  readonly functions: ReadonlyArray<string>
}

/** From the build's Node (the project's Node.js Version setting); an odd major rounds up. */
export function planRuntime(version: string): string {
  const major = Number.parseInt(version.replace(/^v/, ''), 10)
  if (!Number.isInteger(major)) {
    throw new Error(`cannot read a Node major version from ${version}`)
  }
  const floor = NODE_RUNTIMES[0]
  if (major < floor) {
    throw new Error(
      `this build runs on Node ${major}, and the oldest runtime it can deploy to is ${floor}. Set the project's Node.js Version to ${floor}.x or later (apps/api/DEPLOY.md §1)`,
    )
  }
  const runtime = NODE_RUNTIMES.find((supported) => supported >= major)
  return `nodejs${runtime ?? NODE_RUNTIMES[NODE_RUNTIMES.length - 1]}.x`
}

export function runtimeTarget(runtime: string): string {
  return esbuildTarget(runtime.replace(/^nodejs/, 'v').replace(/\.x$/, ''))
}

export function functionConfig(
  runtime: string,
  maxDuration?: number,
  regions?: readonly string[],
): FunctionConfig {
  return {
    runtime,
    handler: 'index.mjs',
    launcherType: 'Nodejs',
    shouldAddHelpers: false,
    supportsResponseStreaming: true,
    ...(maxDuration === undefined ? {} : { maxDuration }),
    ...(regions === undefined ? {} : { regions }),
  }
}

const REGION_ID = /^[a-z]{3}\d$/

/**
 * `FUNCTION_REGIONS` ("arn1" or "arn1,fra1") pins the functions beside the
 * data stores; every database and redis round trip otherwise crosses the
 * distance between Vercel's default region and them. Unset leaves the
 * platform default. A malformed value fails the build: deployed, it would
 * only show up as the latency coming back.
 */
export function planRegions(raw: string | undefined): string[] | undefined {
  const regions = parseCsvList(raw)
  const invalid = regions.filter((region) => !REGION_ID.test(region))
  if (invalid.length > 0) {
    throw new Error(
      `FUNCTION_REGIONS entries are not Vercel region ids: ${invalid.join(' ')}`,
    )
  }
  return regions.length > 0 ? regions : undefined
}

/**
 * `filesystem` first, so the replay path reaches its own function. A `dest` picks the function
 * without rewriting the URL Hono routes on.
 */
export function buildConfig(): BuildOutputConfig {
  return {
    version: 3,
    routes: [{ handle: 'filesystem' }, { src: '/(.*)', dest: `/${FUNCTION}` }],
  }
}

export interface BuildOutputOptions {
  readonly packageDir?: string
  readonly outputDir?: string
  readonly nodeVersion?: string
  readonly regions?: readonly string[]
  readonly log?: (message: string) => void
}

/** Clears the directory first: a stale function would deploy beside the new one. */
export async function writeBuildOutput(
  options: BuildOutputOptions = {},
): Promise<BuildReport> {
  const packageDir = options.packageDir ?? PACKAGE_DIR
  const log = options.log ?? ((message: string) => console.info(message))
  const runtime = planRuntime(options.nodeVersion ?? process.version)
  const regions = options.regions ?? planRegions(process.env.FUNCTION_REGIONS)

  const outputDir = options.outputDir ?? resolve(packageDir, OUTPUT_DIRECTORY)
  rmSync(outputDir, { recursive: true, force: true })

  // Must exist even if empty, or the deployment falls back to serving the project root.
  mkdirSync(resolve(outputDir, 'static'), { recursive: true })

  const bundle = resolve(outputDir, `functions/${FUNCTION}.func/index.mjs`)
  mkdirSync(dirname(bundle), { recursive: true })
  await build(
    bundleOptions({
      entry: resolve(packageDir, BUNDLE_ENTRY),
      outfile: bundle,
      target: runtimeTarget(runtime),
    }),
  )
  writeFileSync(
    resolve(dirname(bundle), '.vc-config.json'),
    `${JSON.stringify(functionConfig(runtime, undefined, regions), null, 2)}\n`,
  )

  // A copy, not a symlink: a `.func` that silently deployed empty would show only as ingest stopping.
  const replay = resolve(outputDir, `functions/${CRON_FUNCTION}.func/index.mjs`)
  mkdirSync(dirname(replay), { recursive: true })
  copyFileSync(bundle, replay)
  writeFileSync(
    resolve(dirname(replay), '.vc-config.json'),
    `${JSON.stringify(
      functionConfig(runtime, REPLAY_MAX_DURATION_SECONDS, regions),
      null,
      2,
    )}\n`,
  )

  writeFileSync(
    resolve(outputDir, 'config.json'),
    `${JSON.stringify(buildConfig(), null, 2)}\n`,
  )

  const bundleBytes = statSync(bundle).size
  log(
    `built ${FUNCTION} and ${CRON_FUNCTION} for ${runtime} — ${Math.round(bundleBytes / 1024)} KB each, in ${OUTPUT_DIRECTORY}`,
  )
  return { runtime, bundleBytes, functions: [FUNCTION, CRON_FUNCTION] }
}
