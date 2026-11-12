import { describe, expect, it } from 'vitest'
import { globMatches, workspaceIncludes } from './workspace-layout'

describe('globMatches', () => {
  it('stops a single star at a path separator', () => {
    expect(globMatches('apps/*', 'apps/web')).toBe(true)
    expect(globMatches('apps/*', 'apps/web/src')).toBe(false)
    expect(globMatches('apps/*', 'apps')).toBe(false)
  })

  it('lets a double star cross separators', () => {
    expect(globMatches('packages/**', 'packages/core')).toBe(true)
    expect(globMatches('packages/**', 'packages/group/core')).toBe(true)
  })

  it('lets a double star mid-pattern match no segment at all', () => {
    expect(globMatches('apps/**/web', 'apps/web')).toBe(true)
    expect(globMatches('apps/**/web', 'apps/group/web')).toBe(true)
    expect(globMatches('apps/**/web', 'apps/group/api')).toBe(false)
  })

  it('matches a star partway through a segment', () => {
    expect(globMatches('apps/web-*', 'apps/web-admin')).toBe(true)
    expect(globMatches('apps/web-*', 'apps/api')).toBe(false)
  })

  it('reads a dot as a dot, not as any character', () => {
    expect(globMatches('apps/a.b', 'apps/axb')).toBe(false)
  })
})

describe('workspaceIncludes', () => {
  it('lets a later exclusion remove what an earlier glob took in', () => {
    const globs = ['packages/*', '!packages/legacy']

    expect(workspaceIncludes(globs, 'packages/core')).toBe(true)
    expect(workspaceIncludes(globs, 'packages/legacy')).toBe(false)
  })

  it('lets a later glob take back in what an exclusion removed', () => {
    const globs = ['packages/*', '!packages/legacy', 'packages/legacy']

    expect(workspaceIncludes(globs, 'packages/legacy')).toBe(true)
  })

  it('excludes a package no glob mentions', () => {
    expect(workspaceIncludes(['apps/*', 'packages/*'], 'tools/codegen')).toBe(
      false,
    )
  })
})
