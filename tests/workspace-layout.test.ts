import { describe, expect, it } from 'vitest'
import { workspaceIncludes } from './workspace-layout'

// Measured against pnpm 10.34.3 by listing `pnpm -r` against each of these
// in a scratch workspace, not read off the docs.
describe('workspaceIncludes', () => {
  it('stops a single star at a path separator', () => {
    expect(workspaceIncludes(['apps/*'], 'apps/web')).toBe(true)
    expect(workspaceIncludes(['apps/*'], 'apps/web/src')).toBe(false)
  })

  it('lets a double star cross separators', () => {
    expect(workspaceIncludes(['packages/**'], 'packages/group/core')).toBe(true)
    expect(workspaceIncludes(['apps/**/web'], 'apps/web')).toBe(true)
  })

  it('reads a brace list and a single-character star', () => {
    const braced = ['packages/{core,legacy}']
    expect(workspaceIncludes(braced, 'packages/core')).toBe(true)
    expect(workspaceIncludes(braced, 'packages/contracts')).toBe(false)

    expect(workspaceIncludes(['packages/cor?'], 'packages/core')).toBe(true)
    expect(workspaceIncludes(['packages/cor?'], 'packages/corex')).toBe(false)
  })

  it('lets an exclusion win wherever it sits', () => {
    expect(
      workspaceIncludes(['packages/*', '!packages/core'], 'packages/core'),
    ).toBe(false)
    expect(
      workspaceIncludes(['!packages/core', 'packages/*'], 'packages/core'),
    ).toBe(false)
    expect(
      workspaceIncludes(
        ['packages/*', '!packages/core', 'packages/core'],
        'packages/core',
      ),
    ).toBe(false)
  })

  it('excludes a package no glob mentions', () => {
    expect(workspaceIncludes(['apps/*', 'packages/*'], 'tools/codegen')).toBe(
      false,
    )
  })
})
