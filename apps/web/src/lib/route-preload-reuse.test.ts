import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Regression guard for VEN-860: the router preloads on intent
// (`defaultPreload: 'intent'`) with `defaultPreloadStaleTime: 0`, so the
// hover that precedes a click runs the loader, and then the click runs it
// *again*. Whether that costs a second round trip is decided entirely by
// what sits behind the loader, and a route added without either of the two
// answers below silently doubles the cost of every hover over its link —
// which is what /feed and /activity did until this change.
//
// The two answers in use here:
//  (a) prime the shared query cache (`context.queryClient`), where query
//      staleTime decides — the pattern for anything per-viewer or paged,
//      because the component reads the same entry and can refresh it in the
//      background;
//  (b) declare a route-level `preloadStaleTime`, which makes the router
//      itself reuse the preloaded match — enough for a public, rarely
//      changing payload (/welcome).
//
// What this cannot see: a loader that does (a) for part of its data and still
// awaits a server fn for the rest, which is how /venues/$did reads the viewer's
// own state (tracked separately — it is the same split /events/$did/$rkey took
// in VEN-861).

// Lives here rather than in src/routes, where the router CLI would warn
// about a file that exports no Route.
const ROUTES = resolve(__dirname, '..', 'routes')

// Recursive: a route nested under src/routes/<dir>/ is as much a route as a
// top-level one, and exempting it would quietly hollow this check out.
function routeModules(): string[] {
  return readdirSync(ROUTES, { recursive: true, encoding: 'utf8' }).filter(
    (f) => /\.tsx$/.test(f),
  )
}

// The root route is the one exception: its loader resolves the session for
// the header, it must not re-run per navigation at all, and `shouldReload:
// false` is how it says so.
const ROOT = '__root.tsx'

// `import type` never reaches the bundle, so it can't be a loader reaching for
// a server fn. Anchored on the statement's own `from` clause — not the next
// string literal anywhere in the file, which is how the client-bundle guard
// does it — so a type declaration carrying no literal can't make this swallow
// the import after it and quietly pass everything.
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
      // The call, not the mention: a comment naming `context.queryClient`
      // would satisfy a substring check, and a loader that destructures
      // `{ context: { queryClient } }` would fail one.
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
      "import type { A } from '#/lib/a/functions'",
      'export type B = { c: string }',
      "import { d } from '#/lib/d/functions'",
    ].join('\n')
    const stripped = withoutTypeImports(source)
    expect(stripped).not.toContain('#/lib/a/functions')
    expect(stripped).toContain('#/lib/d/functions')
  })

  it('the event card link preloads on viewport, not only on intent', () => {
    // VEN-1047: a click on a card that is already on screen should find the
    // event page in the query cache. Anchored to the event link's own `to`,
    // not the whole file — a viewport preload on some other Link must not
    // satisfy this, and the window is sized to stay inside one JSX element.
    // (The activity rail deliberately stays on intent; see its Link comment.)
    const source = readFileSync(
      resolve(__dirname, '..', 'components', 'event-card.tsx'),
      'utf8',
    )
    // The window spans the link's props (comments included) but is far too
    // short to reach the next <Link> in the file.
    expect(source).toMatch(
      /to="\/events\/\$did\/\$rkey"[\s\S]{0,2000}?preload="viewport"/,
    )
  })

  it('the two feed routes read their payload through the query cache', () => {
    // Named rather than left to the rule above, because the regression that
    // motivated it was specifically these two: the landing page (For You, on
    // `/` since VEN-975) and a permanent bottom-nav tab, both behind the most
    // expensive read in the app (a cold-store sweep, the activity log, the
    // viewer's bookmark walk, a Bluesky follow walk and two appview fetches).
    for (const name of ['index.tsx', 'activity.tsx']) {
      const source = readFileSync(join(ROUTES, name), 'utf8')
      // Not ensureQueryData, which serves whatever the entry holds without
      // consulting its staleTime or its invalidation and would make both of
      // those decorative (see forYouQuery) — these two payloads are the ones
      // where that distinction is load-bearing. fetchQuery was the answer
      // until VEN-996 stopped these loaders awaiting the read; prefetchQuery
      // *is* fetchQuery with the result and the rejection dropped, so it
      // keeps every one of those rules. (The two public feeds went the other
      // way, and say why on their own loaders.)
      expect(source).toMatch(/context\.queryClient\.prefetchQuery\(/)
      expect(source).not.toMatch(/queryClient\.ensure\w*Quer/)
      // The server fn is reached through the query's queryFn now; a route that
      // imports one again has a loader calling it directly. Type-only imports
      // are exempt — the payload types live beside the fn that returns them
      // and are erased from the bundle, so they are stripped before matching.
      expect(withoutTypeImports(source)).not.toMatch(/\/functions'/)
    }
  })
})
