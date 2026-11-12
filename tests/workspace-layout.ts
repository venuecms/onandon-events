import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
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

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.output',
  '.nitro',
  '.tanstack',
  '.vercel',
  'dist',
  'public',
  'src',
])

/**
 * Every directory in the repo that holds a package.json, found by walking the
 * tree rather than by reading the workspace globs — so a package added
 * outside them is a failure rather than a silent omission from `pnpm -r`.
 */
export function discoverPackageDirs(dir = REPO_ROOT, depth = 3): Array<string> {
  if (depth === 0) return []
  const found: Array<string> = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue
    const child = join(dir, entry.name)
    if (existsSync(join(child, 'package.json'))) {
      found.push(relative(REPO_ROOT, child))
    }
    found.push(...discoverPackageDirs(child, depth - 1))
  }
  return found
}

export function workspacePackages(): Array<WorkspacePackage> {
  return discoverPackageDirs()
    .sort()
    .map((dir) => ({ dir, manifest: readManifest(dir) }))
}

/** A pnpm workspace glob — `apps/*` and friends — as a matcher. */
export function globMatches(glob: string, dir: string): boolean {
  const pattern = glob
    .split('/')
    .map((segment) =>
      segment === '**'
        ? '.*'
        : segment === '*'
          ? '[^/]+'
          : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    )
    .join('/')
  return new RegExp(`^${pattern}$`).test(dir)
}
