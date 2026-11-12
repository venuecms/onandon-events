import { describe, expect, it } from 'vitest'
import { globMatches, workspaceCovers } from './workspace-layout'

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

describe('workspaceCovers', () => {
  it('accounts for a package an exclusion deliberately leaves out', () => {
    const globs = ['packages/*', '!packages/legacy']

    expect(workspaceCovers(globs, 'packages/core')).toBe(true)
    expect(workspaceCovers(globs, 'packages/legacy')).toBe(true)
  })

  it('does not account for a package no glob mentions', () => {
    expect(workspaceCovers(['apps/*', 'packages/*'], 'tools/codegen')).toBe(
      false,
    )
  })
})
