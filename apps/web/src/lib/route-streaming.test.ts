import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Regression guard for VEN-996. Two separate promises this app makes about
// how a page arrives, both of which a new route breaks by default:
//
//  1. A navigation reacts at once. Clicking a link runs the route's loader,
//     and until it resolves the router paints whatever the route's
//     `pendingComponent` is — with none declared the *previous* page stays on
//     screen with no acknowledgement at all, which is what every route in
//     here did before this change (`defaultPendingComponent` was unset, and
//     `renderPending` returns null without one, so `defaultPendingMs` never
//     mattered).
//
//  2. The document doesn't wait for the page's own data. A loader that
//     `await`s its read holds the whole SSR response — /events and /map were
//     1.8s and 2.4s to first byte in production for that reason. Priming the
//     query cache *without* awaiting lets the shell and the page frame flush
//     while the read runs, and the component suspends on the same entry
//     under its own boundary, which router-ssr-query streams in after.
const ROUTES = resolve(__dirname, '..', 'routes')

function routeModules(): string[] {
  return readdirSync(ROUTES, { recursive: true, encoding: 'utf8' }).filter(
    (f) => /\.tsx$/.test(f),
  )
}

// The root is the frame itself, not a page in it: it renders the header, the
// nav and the footer that every pending page is painted *inside*, so a
// skeleton standing in for the root would replace exactly the chrome this
// change exists to keep on screen. Its loader is a cookie read plus one KV
// GET and never re-runs (`shouldReload: false`).
const ROOT = '__root.tsx'

function source(name: string): string {
  return readFileSync(join(ROUTES, name), 'utf8')
}

// The route's `loader:` option, up to the `component:` that follows it. The
// assertions below are about what the loader does and nothing else — an
// unbounded search of the module would see `await`s in the page's own
// handlers and the word `async` in a comment.
function loaderBody(src: string): string {
  const start = src.indexOf('  loader:')
  const end = src.indexOf('  component:', start)
  expect(start, 'no loader in this route').toBeGreaterThan(-1)
  expect(end, 'no component after the loader').toBeGreaterThan(start)
  return src.slice(start, end)
}

// Routes that only redirect (`/feed`, `/search`) have no component and never
// paint, so neither promise applies to them.
function isPageRoute(src: string): boolean {
  return /^\s*component:/m.test(src)
}

describe('routes acknowledge a navigation before their data arrives', () => {
  it('every page route declares a pendingComponent', () => {
    const offenders = routeModules().filter(
      (name) =>
        name !== ROOT &&
        isPageRoute(source(name)) &&
        !/^\s*pendingComponent:/m.test(source(name)),
    )
    expect(offenders).toEqual([])
  })

  it('the router backstops a route that forgets one, and shows it promptly', () => {
    const src = readFileSync(resolve(__dirname, '..', 'router.tsx'), 'utf8')
    expect(src).toMatch(/defaultPendingComponent:/)
    // router-core defaults this to 1000ms, which is longer than most of these
    // navigations take — the skeleton would never appear on the ones it is
    // for. Any explicit value under a quarter of a second is the promise;
    // the exact number is a judgement call that belongs in router.tsx.
    const ms = /defaultPendingMs:\s*([0-9_]+)/.exec(src)
    expect(ms).not.toBeNull()
    expect(Number(ms![1].replaceAll('_', ''))).toBeLessThanOrEqual(250)
  })
})

describe('routes stream their page body instead of blocking the document', () => {
  // The four reads that used to sit in front of a whole SSR response. Named
  // rather than derived, because the rule has real exceptions below and a
  // blanket ban would just be commented out by the next route that needs one.
  const STREAMING = [
    'index.tsx',
    'events.index.tsx',
    'activity.tsx',
    'map.tsx',
    // Added with the page itself (VEN-1000) rather than retrofitted: its read
    // is a walk of the viewer's whole bookmark collection on their PDS, which
    // is exactly the kind of read this rule exists to keep off first byte.
    'saved.tsx',
  ]

  it.each(STREAMING)('%s primes its query without awaiting it', (name) => {
    const loader = loaderBody(source(name))
    // The rule is the *await*, not which priming call: whether an entry is
    // filled by ensure*, prefetch* or fetch* is a per-route judgement about
    // what a hover should cost, and each loader says which it made and why.
    // What they have in common is that none of them holds the promise — a
    // loader that does is the blocking version it replaced, with extra steps.
    expect(loader).toMatch(/queryClient\.(?:ensure|fetch|prefetch)\w*Quer\w*\(/)
    // Three ways a loader goes back to blocking, and all three are visible
    // here: declaring itself async, awaiting anything, or handing the router
    // the promise to await on its behalf. The last is why `void` has to be
    // there and not just absent-mindedly omitted.
    expect(loader).not.toMatch(/^\s*loader: async/)
    expect(loader).not.toMatch(/\bawait\b/)
    expect(loader).toMatch(/\bvoid\b/)
  })

  it.each(STREAMING)('%s suspends under its own boundary', (name) => {
    const src = source(name)
    // Not the router's route-level boundary, which would replace the page's
    // own frame — the heading, the filter bar, the two-column layout — with a
    // skeleton it had everything it needed to paint. The fallback goes inside
    // the component, around the part that is actually waiting.
    expect(src).toMatch(/<Suspense\b/)
    expect(src).toMatch(/useSuspense(?:Infinite)?Query\(/)
  })

  // Not every route can give up its loader's await, and the reasons are
  // specific rather than a shortfall:
  //
  //  - /events/$did/$rkey and /venues/$did answer `notFound()` out of the
  //    loader, which is a decision about *which* page this is. Streaming it
  //    would mean committing to the event page and then replacing it with the
  //    404, after the status line had already gone out as 200.
  //  - /welcome's payload is public, slow-churning and small, and the route
  //    reuses the preloaded match outright (`preloadStaleTime`), so the hover
  //    over "Get started" has normally already paid for it.
  //  - /login has no read at all.
  it('the routes that still block say why', () => {
    const blocking = routeModules().filter((name) => {
      const src = source(name)
      return (
        name !== ROOT &&
        isPageRoute(src) &&
        /^\s*loader:/m.test(src) &&
        !STREAMING.includes(name)
      )
    })
    expect(blocking.sort()).toEqual([
      'events.$did.$rkey.tsx',
      'venues.$did.tsx',
      'welcome.tsx',
    ])
  })
})
