import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = resolve(__dirname, '..', '..')

function sourceFiles(): Array<{ path: string; source: string }> {
  return readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => ({ path: f, source: readFileSync(join(SRC, f), 'utf8') }))
}

describe('filter reporting', () => {
  it('every control on a feed route filters through the wrapped callbacks', () => {
    const routes = sourceFiles().filter(({ source }) =>
      /<EventFilters\s/.test(source),
    )
    expect(routes.length).toBeGreaterThanOrEqual(2)

    for (const { path, source } of routes) {
      expect(source, path).toContain('useTrackedFilters(')
      const applied = [...source.matchAll(/onApply=\{(\w+)\}/g)].map(
        (m) => m[1],
      )
      expect(applied.length, path).toBeGreaterThan(0)
      expect([...new Set(applied)], path).toEqual(['apply'])
      for (const name of source.matchAll(/onClear=\{(\w+)\}/g)) {
        expect(name[1], path).toBe('clear')
      }
    }
  })

  it('the filter bar itself reports nothing', () => {
    const bar = readFileSync(
      resolve(SRC, 'components', 'event-filters.tsx'),
      'utf8',
    )
    expect(bar).not.toMatch(/\btrack\(/)
  })
})

describe('the analytics mount', () => {
  it('is the only place the SDK is started', () => {
    const callers = sourceFiles()
      .filter(({ path }) => path !== 'lib/analytics/client.ts')
      .filter(({ source }) => /\bstartAnalytics\(/.test(source))
      .map(({ path }) => path)
    expect(callers).toEqual(['components/analytics.tsx'])
  })

  it('reaches posthog-js only through a dynamic import', () => {
    const offenders = sourceFiles()
      .filter(({ source }) => /from\s*['"]posthog-js['"]/.test(source))
      .filter(({ source }) =>
        /(?:^|\n)\s*import\s+(?!type\b)[^\n]*from\s*['"]posthog-js['"]/.test(
          source,
        ),
      )
      .map(({ path }) => path)
    expect(offenders).toEqual([])
  })
})
