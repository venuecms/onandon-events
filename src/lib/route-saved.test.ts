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

// VEN-1032: the Saved page is an agenda keyed by day, not the card grid every
// browsing feed uses. Two things about that are easy to lose in an edit and
// invisible without a browser, so they are asserted on the source the same
// way the rest of this file is.
describe('the Saved agenda', () => {
  const source = read('routes', 'saved.tsx')

  it('orders the list before grouping it', () => {
    // composeSaved sorts ascending by start and agendaDays keeps the caller's
    // order, so a bare `agendaDays(items)` opens a viewer with any history on
    // the oldest thing they ever saved. The grid hid that by bucketing
    // "Earlier" last; a day-keyed list has nowhere to hide it.
    expect(source).toContain('agendaUpcomingFirst(items')
  })

  it('hands the gutter a `now`, so a day in another year says which', () => {
    // The third argument is the whole of formatAgendaDay's year suffix, and
    // this is the one page it was written for — a saved list holds events
    // from any year, and the grid it replaced printed the full date on every
    // card. It was dropped once already, silently.
    // Whitespace-normalised, so prettier rewrapping the call is not a
    // failure; the last argument is what this is about. `locale` leads since
    // VEN-1096 — the gutter's weekday is translated, so agendaDays needs the
    // viewer's language as well as their zone.
    expect(source.replace(/\s+/g, ' ')).toMatch(
      /agendaDays\( locale, agendaUpcomingFirst\(.*?\), timeZone, now, \)/,
    )
  })
})
