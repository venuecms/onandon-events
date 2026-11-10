import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Static guards for the analytics wiring. The suite has no DOM environment,
// so none of this can be asserted by rendering — and these are exactly the
// invariants that break silently: nothing throws, the page works, the events
// just stop arriving, and nobody notices until a dashboard is read a month
// later.

const SRC = resolve(__dirname, '..', '..')

function sourceFiles(): Array<{ path: string; source: string }> {
  return readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => ({ path: f, source: readFileSync(join(SRC, f), 'utf8') }))
}

describe('filter reporting', () => {
  // The bug this exists for: tracking first lived inside EventFilters, which
  // covered the filter bar and silently missed /events' interest chips —
  // they narrow the feed through the route's own apply, not through the bar.
  // Wrapping at the route is what makes "every control that filters is
  // reported" true, so a route that renders the bar without the hook is the
  // regression to catch.
  it('every control on a feed route filters through the wrapped callbacks', () => {
    // `<EventFilters\s` rather than `\b`, so a `Partial<EventFilters>` type
    // annotation is not mistaken for the component.
    const routes = sourceFiles().filter(({ source }) =>
      /<EventFilters\s/.test(source),
    )
    // Non-vacuous: a regex that matched nothing would make everything below
    // pass without checking a thing.
    expect(routes.length).toBeGreaterThanOrEqual(2)

    for (const { path, source } of routes) {
      expect(source, path).toContain('useTrackedFilters(')
      // Each route keeps its raw navigate callbacks around to hand to the
      // hook; what the controls receive has to be the hook's wrappers. This
      // is the assertion that would have caught the interest chips.
      const applied = [...source.matchAll(/onApply=\{(\w+)\}/g)].map(
        (m) => m[1],
      )
      expect(applied.length, path).toBeGreaterThan(0)
      expect([...new Set(applied)], path).toEqual(['apply'])
      // There is no onClear on these routes since VEN-1081 took the filter
      // bar's Clear button out: every filter comes off its own chip now, and
      // a chip is a patch. The rule stays in force for a control that gets
      // one back — asserted per match rather than over the whole list, which
      // would read as "this route must pass none".
      for (const name of source.matchAll(/onClear=\{(\w+)\}/g)) {
        expect(name[1], path).toBe('clear')
      }
    }
  })

  it('the filter bar itself reports nothing', () => {
    // Keeping it presentational is the other half: tracking in both places
    // would double-count every filter change on /events and /map.
    const bar = readFileSync(
      resolve(SRC, 'components', 'event-filters.tsx'),
      'utf8',
    )
    expect(bar).not.toMatch(/\btrack\(/)
  })
})

describe('the analytics mount', () => {
  it('is the only place the SDK is started', () => {
    // posthog.init is not free and `start()` being idempotent is a property
    // of the client, not of its callers. One caller keeps it that way.
    const callers = sourceFiles()
      // Skip the module that declares it; this is about call sites.
      .filter(({ path }) => path !== 'lib/analytics/client.ts')
      .filter(({ source }) => /\bstartAnalytics\(/.test(source))
      .map(({ path }) => path)
    expect(callers).toEqual(['components/analytics.tsx'])
  })

  it('reaches posthog-js only through a dynamic import', () => {
    // A static import would pull ~100KB of SDK into the entry chunk and into
    // the server graph, where `window` does not exist. The client's
    // `import('posthog-js')` is what keeps it a lazily-fetched chunk.
    const offenders = sourceFiles()
      .filter(({ source }) => /from\s*['"]posthog-js['"]/.test(source))
      // A type-only import is erased, so it costs nothing at runtime.
      .filter(({ source }) =>
        /(?:^|\n)\s*import\s+(?!type\b)[^\n]*from\s*['"]posthog-js['"]/.test(
          source,
        ),
      )
      .map(({ path }) => path)
    expect(offenders).toEqual([])
  })
})
