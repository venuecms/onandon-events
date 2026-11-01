import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// VEN-975: For You is the landing page and the first tab in the nav. It used
// to be a tab beside All Events, reached from `/` by an SSR-only redirect that
// fired for signed-in viewers only — so a signed-out visitor landed on All
// Events, and a refresh of All Events while signed in bounced away from it.
// Both halves of that are now plain routes: `/` is For You, `/events` is the
// All Events feed and owns the filter params.
//
// Source-reading, like route-preload-reuse.test.ts: there is no DOM here, and
// what matters is which route file owns which path — a swap that renders the
// right component under the wrong path is exactly the regression to catch.
const SRC = resolve(__dirname, '..')

function read(...parts: string[]): string {
  return readFileSync(join(SRC, ...parts), 'utf8')
}

describe('the landing page', () => {
  it('is For You, served at "/" for every viewer', () => {
    const source = read('routes', 'index.tsx')
    expect(source).toContain("createFileRoute('/')")
    // The payload, through the query cache the hover already filled — the
    // route-level rule in route-preload-reuse.test.ts covers the how; this is
    // about it being *this* payload, so the landing page is the personal feed
    // and not the index feed under a new name.
    expect(source).toContain('forYouQuery(')
    // No cookie-gated bounce left: the decision does not depend on who is
    // looking, and the signed-out hero is part of the page.
    expect(source).not.toContain('hasSessionCookie')
    // And a boundary of its own: there is none above this route, so a failed
    // round trip on the front door would otherwise be the router's raw error
    // box. The All Events feed took its own with it to /events.
    expect(source).toMatch(/^\s*errorComponent:/m)
  })

  it('forwards a filtered legacy "/" link to All Events instead of eating it', () => {
    const source = read('routes', 'index.tsx')
    expect(source).toContain('carriesFilterParams(')
    // By href, carrying the query string over verbatim: forwarding the parsed
    // filters instead would rebuild the URL out of EventFilters alone and drop
    // whatever else a shared link carried.
    expect(source).toMatch(
      /redirect\(\{ href: `\/events\$\{location\.searchStr\}` \}\)/,
    )
  })

  it('keeps the first-run onboarding entry on the page a new visitor lands on', () => {
    // The nudge is the only route into /welcome, and it used to sit on `/`
    // because `/` was All Events. The signed-out half of For You renders its
    // own hero and returns early, so it needs its own copy — without one, the
    // viewers onboarding is for would never see it.
    const source = read('routes', 'index.tsx')
    // Bounded to the signed-out branch on purpose: the signed-in feed renders
    // its own nudge further down, so an unbounded search would pass with the
    // hero carrying nothing.
    const start = source.indexOf('if (!signedIn) {')
    const signedOut = source.slice(start, source.indexOf('\n  return (', start))
    expect(signedOut).toContain('<WelcomeNudge />')
  })

  it('leaves All Events a route of its own, so it survives a refresh', () => {
    // The whole reason it is not a redirect target off `/`: a bookmark, a
    // reload, or a shared URL has to land back on the filtered feed.
    const source = read('routes', 'events.index.tsx')
    expect(source).toContain("createFileRoute('/events/')")
    expect(source).toContain('validateSearch: toEventFilters')
    expect(source).toContain('eventsInfiniteQuery(')
  })

  it('keeps /feed resolving, for the links and returnTo values already out there', () => {
    const source = read('routes', 'feed.tsx')
    expect(source).toMatch(/redirect\(\{\s*to: '\/'/)
  })
})

// The nav row inside the header's <nav>, in document order.
function headerNavLinks(): Array<{ to: string; label: string }> {
  const source = read('components', 'site-header.tsx')
  const nav = source.slice(source.indexOf('<nav'), source.indexOf('</nav>'))
  return [
    ...nav.matchAll(/to="([^"]+)"[\s\S]*?>\s*([A-Za-z][A-Za-z ]*?)\s*</g),
  ].map(([, to, label]) => ({ to, label }))
}

describe('the header nav', () => {
  it('lists For You first', () => {
    expect(headerNavLinks()).toEqual([
      { to: '/', label: 'For You' },
      { to: '/events', label: 'All Events' },
      { to: '/map', label: 'Map' },
    ])
  })

  it('still sends the bottom nav and the search alias to the filtered feed', () => {
    // Two paths that used to point at `/` for the All Events feed; pointing
    // them at For You would strand the filters each one carries (the bottom
    // nav's own Events tab, and the geo/search links /search exists for).
    expect(read('components', 'mobile-nav.tsx')).toContain('to="/events"')
    expect(read('routes', 'search.tsx')).toMatch(
      /redirect\(\{\s*to: '\/events'/,
    )
  })
})
