import {
  copyFileSync,
  mkdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, resolve } from 'node:path'
import { build } from 'esbuild'
import { bundleOptions, esbuildTarget } from '../../build.ts'
import { PACKAGE_DIR } from '../../paths.ts'

// Packaging for one platform, around the bundle every platform gets. A build
// that writes `.vercel/output` is handed over as finished work: no detection,
// no compile, no `node_modules` to trace. Delete this directory and
// `vercel.json` and the service still builds (`pnpm bundle`) and still runs
// (`node dist/server.mjs`) — asserted by `src/deploy/boundary.test.ts`.
//
// https://vercel.com/docs/build-output-api/v3

/** Written by this build and read by the platform; everything else is ignored. */
export const OUTPUT_DIRECTORY = '.vercel/output'

/**
 * The function, named as a route's `dest` names it:
 * `.vercel/output/functions/api.func`. Called `api` because that is the prefix
 * the service's own infrastructure paths already live under — `/api/feed.xml`,
 * `/api/cron/replay` — so a request that reaches it by the catch-all below is
 * reported under a path that exists.
 */
export const FUNCTION = 'api'

/**
 * The replay, deployed as a second function over the same bundle so that
 * `maxDuration` applies to it alone. A duration is a property of a function
 * and not of a path inside one, so the only way to give the ingest five
 * minutes without giving every read five minutes is a second function the
 * router prefers for that one path. A long-running server has no such split,
 * which is why this lives here and not in the route.
 */
export const CRON_FUNCTION = 'api/cron/replay'

/** Long enough for a replay from the ingest horizon, and the platform's ceiling. */
export const REPLAY_MAX_DURATION_SECONDS = 300

/** The module the function bundles from. */
export const BUNDLE_ENTRY = 'src/deploy/vercel/entry.ts'

/**
 * The platform's Node runtimes, oldest first. 20 is deliberately absent: the
 * build command runs TypeScript under plain `node`, which needs 22, so a
 * project set to 20 fails before it could ask for a `nodejs20.x` function.
 */
const NODE_RUNTIMES = [22, 24, 26] as const

export interface FunctionConfig {
  readonly runtime: string
  readonly handler: string
  readonly launcherType: 'Nodejs'
  /**
   * The platform's request/response sugar, which reads and parses the body
   * before the handler sees it. Hono reads the request itself.
   */
  readonly shouldAddHelpers: false
  readonly supportsResponseStreaming: true
  readonly maxDuration?: number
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
  /** Every function written, by the name its `.func` directory carries. */
  readonly functions: ReadonlyArray<string>
}

/**
 * The runtime the emitted functions ask for, from the Node this build runs on.
 * On the platform that is the project's Node.js Version setting, which keeps
 * the runtime chosen in one place — the dashboard — rather than pinned here
 * where it would drift from the image the build actually used.
 *
 * An odd major is rounded up rather than rejected: `node --version` locally is
 * whatever a developer has, and only even majors are ever runtimes.
 */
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

/** What to downlevel to for a runtime: `nodejs22.x` is esbuild's `node22`. */
export function runtimeTarget(runtime: string): string {
  return esbuildTarget(runtime.replace(/^nodejs/, 'v').replace(/\.x$/, ''))
}

export function functionConfig(
  runtime: string,
  maxDuration?: number,
): FunctionConfig {
  return {
    runtime,
    handler: 'index.mjs',
    launcherType: 'Nodejs',
    shouldAddHelpers: false,
    supportsResponseStreaming: true,
    ...(maxDuration === undefined ? {} : { maxDuration }),
  }
}

/**
 * The routing this build publishes, which is the whole of it: `filesystem`
 * first, so a request for a path a function is deployed at reaches that
 * function — which is what gives the replay its own duration — and then
 * everything else to the catch-all.
 *
 * A `dest` selects the function; it does not rewrite what the function reads.
 * Hono routes on the request's own URL, and that is the URL the platform
 * passes through.
 */
export function buildConfig(): BuildOutputConfig {
  return {
    version: 3,
    routes: [{ handle: 'filesystem' }, { src: '/(.*)', dest: `/${FUNCTION}` }],
  }
}

export interface BuildOutputOptions {
  readonly packageDir?: string
  /** Where to write it. Separate from `packageDir` so a test can take it. */
  readonly outputDir?: string
  readonly nodeVersion?: string
  readonly log?: (message: string) => void
}

/**
 * Write `.vercel/output`. The directory is removed first: a stale function
 * from an earlier build would be deployed beside the new one, and it would
 * answer for every path the router prefers it for.
 */
export async function writeBuildOutput(
  options: BuildOutputOptions = {},
): Promise<BuildReport> {
  const packageDir = options.packageDir ?? PACKAGE_DIR
  const log = options.log ?? ((message: string) => console.info(message))
  const runtime = planRuntime(options.nodeVersion ?? process.version)

  const outputDir = options.outputDir ?? resolve(packageDir, OUTPUT_DIRECTORY)
  rmSync(outputDir, { recursive: true, force: true })

  // This service publishes no files of its own. The directory says so, which
  // is what keeps the deployment from falling back to serving a project root
  // full of source.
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
    `${JSON.stringify(functionConfig(runtime), null, 2)}\n`,
  )

  // The same bytes rather than a symlink to them. A symlinked `.func` is
  // followed by the uploader today, but a function that silently deployed
  // empty would only show up as the ingest having stopped, and the duplicate
  // costs the build a file copy.
  const replay = resolve(outputDir, `functions/${CRON_FUNCTION}.func/index.mjs`)
  mkdirSync(dirname(replay), { recursive: true })
  copyFileSync(bundle, replay)
  writeFileSync(
    resolve(dirname(replay), '.vc-config.json'),
    `${JSON.stringify(
      functionConfig(runtime, REPLAY_MAX_DURATION_SECONDS),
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
