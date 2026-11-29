import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HEADER_NAV } from '#/lib/nav/items'

const SRC = resolve(__dirname, '..')

function read(...parts: string[]): string {
  return readFileSync(join(SRC, ...parts), 'utf8')
}

describe('the Saved page', () => {
  it('owns the path the nav points at', () => {
    expect(read('routes', 'saved.tsx')).toContain("createFileRoute('/saved')")
    expect(HEADER_NAV.map((item) => item.to)).toContain('/saved')
  })

  it('reads its payload through the shared query cache', () => {
    const source = read('routes', 'saved.tsx')
    expect(source).toContain('context.queryClient.prefetchQuery(savedQuery(')
    expect(source).not.toMatch(/queryClient\.ensure\w*Quer/)
  })

  it('asks for nothing at all when there is no viewer', () => {
    const source = read('routes', 'saved.tsx')
    const loader = source.slice(
      source.indexOf('loader: ('),
      source.indexOf('component: SavedPage'),
    )
    expect(loader).toMatch(/if \(viewerDid === null\) return\b/)

    expect(source.match(/useSuspenseQuery\(/g)).toHaveLength(1)
    const dispatch = source.slice(
      source.indexOf('function SavedPage('),
      source.indexOf('function SignedOutSaved('),
    )
    expect(dispatch).toContain('<SignedOutSaved />')
    expect(dispatch).not.toContain('useSuspenseQuery')
  })

  it('degrades in place instead of showing an empty list', () => {
    const source = read('routes', 'saved.tsx')
    expect(source).toContain('if (degraded) {')
    expect(source).toMatch(/^\s*errorComponent:/m)
  })

  it('reports a failure before it reports who is looking', () => {
    const source = read('routes', 'saved.tsx')
    const body = source.slice(source.indexOf('function SavedBody('))
    expect(body.indexOf('if (degraded) {')).toBeGreaterThan(-1)
    expect(body.indexOf('if (!signedIn)')).toBeGreaterThan(-1)
    expect(body.indexOf('if (degraded) {')).toBeLessThan(
      body.indexOf('if (!signedIn)'),
    )
  })

  it('accounts for bookmarks the store can no longer resolve', () => {
    expect(read('routes', 'saved.tsx')).toContain('unavailable > 0')
  })
})

describe('the Saved list', () => {
  const source = read('routes', 'saved.tsx')

  it('draws through the one component that owns both shapes', () => {
    expect(source).toContain('<FeedBody')
    expect(source).not.toContain('<EventAgenda')
  })

  it('shapes both of its stand-ins to the setting', () => {
    expect(source).toContain('<AgendaSkeleton view={view} />')
    expect(source).not.toContain('<AgendaSkeleton />')
  })
})
