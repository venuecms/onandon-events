import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DISALLOWED,
  ROBOTS_FILE,
  isAllowed,
  parseRobots,
  serializeRobots,
} from './robots'

const PUBLIC = resolve(__dirname, '../../../public')

/**
 * Driven through the published text, not the rule table: a `Disalow:` typo or a
 * broken agent line yields no rule and fails these assertions rather than
 * shipping a file every crawler ignores.
 */
const groups = parseRobots(serializeRobots())

function allowed(url: string): boolean {
  return isAllowed(url, groups[0])
}

describe('the robots rules a crawler reads', () => {
  it('publishes one group, which every crawler reads', () => {
    expect(groups).toHaveLength(1)
    expect(groups[0].agents).toEqual(['*'])
    expect(groups[0].rules.length).toBeGreaterThan(0)
  })

  it('leaves the pages that carry content crawlable', () => {
    expect(allowed('/')).toBe(true)
    expect(allowed('/events')).toBe(true)
    expect(allowed('/events/did%3Aplc%3Aabc/3n2wqyas3ccaz')).toBe(true)
    expect(allowed('/venues/did%3Aplc%3Aabc')).toBe(true)
  })

  it('refuses the accumulating tag URLs a chip link builds', () => {
    expect(allowed('/events?tag=atproto')).toBe(false)
    expect(allowed('/events?tag=%5B%22atproto%22%2C%22ietf%22%5D')).toBe(false)
    expect(allowed('/?tag=atproto')).toBe(false)
    expect(allowed('/events?q=jazz&tag=atproto')).toBe(false)
  })

  it('refuses every other filter the feed reads off the URL', () => {
    expect(allowed('/events?artist=someone')).toBe(false)
    expect(allowed('/events?city=Stockholm')).toBe(false)
    expect(allowed('/events?location=venue')).toBe(false)
    expect(allowed('/events?mode=online')).toBe(false)
    expect(allowed('/events?q=jazz')).toBe(false)
  })

  it('refuses the map, whose read is the widest one the store serves', () => {
    expect(allowed('/map')).toBe(false)
    expect(allowed('/map?tag=atproto')).toBe(false)
  })

  it('lets the crawler fetch the data the page it renders needs', () => {
    // Rewritten onto this origin, so the query rule would otherwise cover them.
    expect(allowed('/v1/events?tag=atproto')).toBe(true)
    expect(allowed('/v1/viewer')).toBe(true)
    expect(allowed('/api/feed.xml?did=did%3Aplc%3Aabc')).toBe(true)
    expect(allowed('/api/calendar.ics?did=did%3Aplc%3Aabc')).toBe(true)
  })

  it('follows the legacy aliases through to the pages they redirect to', () => {
    expect(allowed('/feed')).toBe(true)
    expect(allowed('/search')).toBe(true)
  })

  it('refuses the surfaces that hold no content for a crawler', () => {
    expect(allowed('/saved')).toBe(false)
    expect(allowed('/login')).toBe(false)
    expect(allowed('/welcome')).toBe(false)
  })

  it('leaves the activity feed crawlable, since it renders signed-out', () => {
    expect(allowed('/activity')).toBe(true)
  })

  it('keeps a query rule behind a wildcard, so a stale parser fails open', () => {
    // A pre-RFC-9309 parser reads a rule through urlparse and drops the query:
    // `/?` would arrive as `/`, disallowing the whole site. Behind `/*` the
    // same parser matches nothing instead.
    for (const rule of DISALLOWED) {
      if (rule.includes('?')) expect(rule.startsWith('/*?')).toBe(true)
    }
  })

  it('is what public/ actually serves', () => {
    // Not a route: a static file is served without waking a function, which is
    // the point when the caller is a crawler.
    expect(readFileSync(resolve(PUBLIC, ROBOTS_FILE), 'utf8')).toBe(
      serializeRobots(),
    )
  })
})
