import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HEADER_NAV } from '#/lib/nav/items'

// VEN-1000: the Saved tab had been a greyed-out placeholder since App View v0
// and now has a page. Source-reading, like route-landing.test.ts and
// route-preload-reuse.test.ts: there is no DOM here, and what these claims are
// about is structural — which read sits in front of which document, and
// whether an anonymous visitor pays for one at all.
const SRC = resolve(__dirname, '..')

function read(...parts: string[]): string {
  return readFileSync(join(SRC, ...parts), 'utf8')
}

describe('the Saved page', () => {
  it('owns the path the nav points at', () => {
    // A route under a different path would leave the tab 404ing while every
    // assertion about the nav model still passed.
    expect(read('routes', 'saved.tsx')).toContain("createFileRoute('/saved')")
    expect(HEADER_NAV.map((item) => item.to)).toContain('/saved')
  })

  it('reads its payload through the shared query cache', () => {
    // `defaultPreload: 'intent'` runs the loader on hover and again on the
    // click, so a loader behind a bare server fn doubles the cost of every
    // hover over this tab (VEN-860). The repo-wide version of this rule lives
    // in route-preload-reuse.test.ts; this is about it being savedQuery.
    const source = read('routes', 'saved.tsx')
    expect(source).toContain('context.queryClient.prefetchQuery(savedQuery(')
    expect(source).not.toMatch(/queryClient\.ensure\w*Quer/)
  })

  it('asks for nothing at all when there is no viewer', () => {
    // Bookmarks are records in the viewer's own repo, so signed out there is
    // nothing to read — and the prompt that renders instead needs no payload.
    // Both halves have to hold or the read is back on the SSR path: the
    // loader's skip (here) and a component that branches before it suspends
    // (below). Same bargain as `/` (VEN-978).
    const source = read('routes', 'saved.tsx')
    const loader = source.slice(
      source.indexOf('loader: ('),
      source.indexOf('component: SavedPage'),
    )
    expect(loader).toMatch(/if \(viewerDid === null\) return\b/)

    // One suspending read in the file, and it is below the viewer branch.
    expect(source.match(/useSuspenseQuery\(/g)).toHaveLength(1)
    const dispatch = source.slice(
      source.indexOf('function SavedPage('),
      source.indexOf('function SignedOutSaved('),
    )
    expect(dispatch).toContain('<SignedOutSaved />')
    expect(dispatch).not.toContain('useSuspenseQuery')
  })

  it('degrades in place instead of showing an empty list', () => {
    // A failed PDS walk comes back as `degraded`, and the difference between
    // "you have saved nothing" and "we could not read your bookmarks" is the
    // whole value of the distinction.
    const source = read('routes', 'saved.tsx')
    expect(source).toContain('if (degraded) {')
    expect(source).toMatch(/^\s*errorComponent:/m)
  })

  it('reports a failure before it reports who is looking', () => {
    // When the session read itself is what failed, fetchSaved can only answer
    // `signedIn: false` — it never found out. Checking that first would tell a
    // viewer the header shows as signed in to go and sign in, over a blipped
    // KV read, and would make the `degraded` it sent in the same breath
    // unreachable.
    const source = read('routes', 'saved.tsx')
    const body = source.slice(source.indexOf('function SavedBody('))
    expect(body.indexOf('if (degraded) {')).toBeGreaterThan(-1)
    expect(body.indexOf('if (!signedIn)')).toBeGreaterThan(-1)
    expect(body.indexOf('if (degraded) {')).toBeLessThan(
      body.indexOf('if (!signedIn)'),
    )
  })

  it('accounts for bookmarks the store can no longer resolve', () => {
    // Saved events age past the retention horizon. Without this the page is
    // quietly shorter than the viewer's own bookmark list.
    expect(read('routes', 'saved.tsx')).toContain('unavailable > 0')
  })
})

// VEN-1032 made the Saved page an agenda keyed by day; VEN-1127 put the shape
// behind the viewer's Images setting, so this page draws whichever shape every
// other feed draws. What is easy to lose in an edit and invisible without a
// browser is that it reads the setting at all, and that both its stand-ins read
// it too.
describe('the Saved list', () => {
  const source = read('routes', 'saved.tsx')

  it('draws through the one component that owns both shapes', () => {
    // So the Saved list and the feed's list cannot drift — a second agenda
    // call site here is how they did before. What each shape renders is
    // asserted on the real output in routes/saved.test.tsx.
    expect(source).toContain('<FeedBody')
    expect(source).not.toContain('<EventAgenda')
  })

  it('shapes both of its stand-ins to the setting', () => {
    // The route's pendingComponent and the payload boundary's fallback. A
    // card-grid placeholder that resolves into a text list is the shape swap
    // the cookie behind the setting exists to prevent, and this page has two
    // places to get it wrong — only one of which a render of the route reaches.
    expect(source).toContain('<AgendaSkeleton view={view} />')
    expect(source).not.toContain('<AgendaSkeleton />')
  })
})
