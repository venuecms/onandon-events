import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Intent preload with `defaultPreloadStaleTime: 0` runs a loader on hover and
// again on click, so each loader must prime the query cache or set preloadStaleTime.

// Here, not in src/routes, where the router CLI warns about a file exporting no Route.
const ROUTES = resolve(__dirname, '..', 'routes')

function routeModules(): string[] {
  return readdirSync(ROUTES, { recursive: true, encoding: 'utf8' }).filter(
    (f) => /\.tsx$/.test(f),
  )
}

// The root's loader must not re-run per navigation (`shouldReload: false`).
const ROOT = '__root.tsx'

// Anchored on the statement's own `from`, so a literal-free type declaration
// can't swallow the import after it.
function withoutTypeImports(source: string): string {
  return source.replace(/^\s*import\s+type\b[^;]*?from\s*['"][^'"]+['"]/gm, '')
}

describe('route loaders reuse what the preload fetched', () => {
  it('every route with a loader either primes the query cache or sets preloadStaleTime', () => {
    const offenders: string[] = []
    for (const name of routeModules()) {
      if (name === ROOT) continue
      const source = readFileSync(join(ROUTES, name), 'utf8')
      if (!/^\s*loader:/m.test(source)) continue
      // The call, not the mention: a comment naming it would pass a substring check.
      const primesCache = /queryClient\.(?:ensure|fetch|prefetch)\w*Quer/.test(
        source,
      )
      const reusesMatch = /^\s*preloadStaleTime:/m.test(source)
      if (!primesCache && !reusesMatch) offenders.push(name)
    }
    expect(offenders).toEqual([])
  })

  it('the root route pins its session read to one run per document', () => {
    const source = readFileSync(join(ROUTES, ROOT), 'utf8')
    expect(source).toMatch(/shouldReload:\s*false/)
  })

  it('erases only the type imports, so the check below cannot be neutered', () => {
    const source = [
      "import type { A } from '#/lib/a/api'",
      'export type B = { c: string }',
      "import { d } from '#/lib/d/api'",
    ].join('\n')
    const stripped = withoutTypeImports(source)
    expect(stripped).not.toContain('#/lib/a/api')
    expect(stripped).toContain('#/lib/d/api')
  })

  it('the event card link preloads on viewport, not only on intent', () => {
    const source = readFileSync(
      resolve(__dirname, '..', 'components', 'event-card.tsx'),
      'utf8',
    )
    // Long enough for the link's props, too short to reach the next <Link>.
    expect(source).toMatch(
      /to="\/events\/\$did\/\$rkey"[\s\S]{0,2000}?preload="viewport"/,
    )
  })

  it('the two feed routes read their payload through the query cache', () => {
    for (const name of ['index.tsx', 'activity.tsx']) {
      const source = readFileSync(join(ROUTES, name), 'utf8')
      // prefetchQuery, not ensureQueryData, which ignores staleTime and invalidation.
      expect(source).toMatch(/context\.queryClient\.prefetchQuery\(/)
      expect(source).not.toMatch(/queryClient\.ensure\w*Quer/)
      // Type-only imports are stripped: payload types live beside the calls.
      expect(withoutTypeImports(source)).not.toMatch(/\/api'/)
    }
  })
})
