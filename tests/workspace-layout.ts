import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parse } from 'yaml'

export const REPO_ROOT = resolve(import.meta.dirname, '..')

export type Manifest = {
  name?: string
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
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

/**
 * Every directory holding a package.json, asked of git rather than of the
 * filesystem: a `.trees/<branch>/` worktree is a whole second checkout, and
 * a walk would read its packages as this one's.
 *
 * Found independently of the workspace globs, so that a package added
 * outside them fails rather than going quietly missing from `pnpm -r`.
 */
export function discoverPackageDirs(): Array<string> {
  const tracked = execFileSync(
    'git',
    ['ls-files', '-z', '--', '*/package.json'],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  )
  return tracked
    .split('\0')
    .filter((path) => path !== '' && !path.includes('node_modules/'))
    .map((path) => dirname(path))
    .sort()
}

export function workspacePackages(): Array<WorkspacePackage> {
  return discoverPackageDirs().map((dir) => ({
    dir,
    manifest: readManifest(dir),
  }))
}

/**
 * Whether `pnpm-workspace.yaml` accounts for a directory. A `!` exclusion
 * counts: pnpm was told about the package and told to leave it out, which is
 * a decision rather than an omission.
 */
export function workspaceCovers(globs: Array<string>, dir: string): boolean {
  return globs.some((glob) =>
    globMatches(glob.startsWith('!') ? glob.slice(1) : glob, dir),
  )
}

/** A pnpm workspace glob — `apps/*`, `packages/**`, `apps/web-*` — matched. */
export function globMatches(glob: string, dir: string): boolean {
  const pattern = glob
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .split('**')
    .map((part) => part.replaceAll('*', '[^/]+'))
    .join('.*')
  return new RegExp(`^${pattern}$`).test(dir)
}
