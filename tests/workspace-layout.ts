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

function isOwnCheckout(path: string): boolean {
  const segments = path.split('/')
  return segments.some((_, index) =>
    existsSync(
      resolve(REPO_ROOT, segments.slice(0, index + 1).join('/'), '.git'),
    ),
  )
}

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

/** Independent of the workspace globs, so a package outside them is caught. */
export function discoverPackageDirs(): Array<string> {
  return repoFiles('*/package.json')
    .map((path) => dirname(path))
    .sort()
}

export function discoverCargoManifests(): Array<string> {
  return repoFiles('*Cargo.toml')
}

export function workspacePackages(): Array<WorkspacePackage> {
  return discoverPackageDirs().map((dir) => ({
    dir,
    manifest: readManifest(dir),
  }))
}

/** Matches pnpm (10.34.3): picomatch globs, and an exclusion wins wherever it sits. */
export function workspaceIncludes(globs: Array<string>, dir: string): boolean {
  const excluded = globs.filter((glob) => glob.startsWith('!'))
  if (excluded.some((glob) => picomatch.isMatch(dir, glob.slice(1)))) {
    return false
  }
  return globs.some(
    (glob) => !glob.startsWith('!') && picomatch.isMatch(dir, glob),
  )
}
