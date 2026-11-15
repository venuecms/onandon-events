import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import picomatch from 'picomatch'
import { parse } from 'yaml'

export const REPO_ROOT = resolve(import.meta.dirname, '..')

export type Manifest = {
  name?: string
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  imports?: Record<string, string>
  exports?: Record<string, string>
  packageManager?: string
  pnpm?: { onlyBuiltDependencies?: Array<string> }
}

export type WorkspaceConfig = {
  packages?: Array<string>
  allowBuilds?: Record<string, boolean>
  catalog?: Record<string, string>
}

export type WorkspacePackage = {
  /** Repo-relative directory, e.g. `apps/web`. */
  dir: string
  manifest: Manifest
}

export function readManifest(dir: string): Manifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, dir, 'package.json'), 'utf8'),
  ) as Manifest
}

export function workspaceConfig(): WorkspaceConfig {
  return parse(
    readFileSync(resolve(REPO_ROOT, 'pnpm-workspace.yaml'), 'utf8'),
  ) as WorkspaceConfig
}

/** A `.trees/<branch>/` worktree is a whole second checkout of this repo. */
function isOwnCheckout(path: string): boolean {
  const segments = path.split('/')
  return segments.some((_, index) =>
    existsSync(
      resolve(REPO_ROOT, segments.slice(0, index + 1).join('/'), '.git'),
    ),
  )
}

/** Every file matching a pathspec, committed or not, in this checkout alone. */
function repoFiles(pathspec: string): Array<string> {
  const listed = execFileSync(
    'git',
    [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      pathspec,
    ],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  )
  return listed
    .split('\0')
    .filter((path) => path !== '' && !path.includes('node_modules/'))
    .filter((path) => !isOwnCheckout(path))
    .sort()
}

/**
 * Every directory holding a package.json, found independently of the
 * workspace globs — so a package added outside them fails rather than going
 * quietly missing from `pnpm -r`.
 */
export function discoverPackageDirs(): Array<string> {
  return repoFiles('*/package.json')
    .map((path) => dirname(path))
    .sort()
}

/** Cargo manifests, the one second toolchain this repo has carried before. */
export function discoverCargoManifests(): Array<string> {
  return repoFiles('*Cargo.toml')
}

export function workspacePackages(): Array<WorkspacePackage> {
  return discoverPackageDirs().map((dir) => ({
    dir,
    manifest: readManifest(dir),
  }))
}

/**
 * Whether `pnpm-workspace.yaml` puts a directory in the workspace. picomatch
 * because that is what pnpm globs with — `**`, `{a,b}` and `?` all have to
 * mean what they mean there.
 *
 * An exclusion wins wherever it sits, measured against pnpm 10.34.3: a later
 * glob naming the package again does not bring it back. And excluded is not
 * covered — `pnpm -r` skips its typecheck and build just as surely as it
 * skips a package nobody listed.
 */
export function workspaceIncludes(globs: Array<string>, dir: string): boolean {
  const excluded = globs.filter((glob) => glob.startsWith('!'))
  if (excluded.some((glob) => picomatch.isMatch(dir, glob.slice(1)))) {
    return false
  }
  return globs.some(
    (glob) => !glob.startsWith('!') && picomatch.isMatch(dir, glob),
  )
}
