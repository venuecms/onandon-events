import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MAX_NAMES } from '#/lib/activity/display'
import type { ComponentProps, ReactNode } from 'react'
import type { ActivityItem } from '#/lib/activity/types'

// The feed's only router dependency is the Link each card's event ref renders
// as, and a Link outside a RouterProvider throws on the first hook. An anchor
// stands in for it; `to`/`params` are the router's own props, so they are
// pulled out of the spread rather than landing on the <a>.
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params: _params,
    ...rest
  }: { to: string; params?: unknown } & ComponentProps<'a'>): ReactNode => (
    <a href={to} {...rest} />
  ),
}))
const { ActivityFeed } = await import('./activity-feed')

const NAMES = ['Alice', 'Bob', 'Cara', 'Dirk', 'Elsa', 'Fay']

// One card for `people` going, carrying an identity for as many of them as the
// join would attach — the page resolves names for at most CARD_NAME_SLOTS, and
// what the pile does with more people than faces is the whole question here.
function card(people: number, named = people): ActivityItem {
  return {
    entry: {
      kind: 'going',
      uri: 'at://did:plc:venue/community.lexicon.calendar.event/show',
      actor: 'did:plc:a0',
      at: '2026-11-01T00:00:00.000Z',
    },
    event: {
      uri: 'at://did:plc:venue/community.lexicon.calendar.event/show',
      did: 'did:plc:venue',
      rkey: 'show',
      name: 'A show',
      createdAt: '2026-11-01T00:00:00.000Z',
      startsAt: '2026-12-01T20:00:00.000Z',
      locations: [{ name: 'The Venue' }],
      tags: [],
      source: 'atproto',
    },
    lines: [
      {
        kind: 'going',
        total: people,
        actors: Array.from({ length: named }, (_, i) => ({
          did: `did:plc:a${i}`,
          profile: { displayName: NAMES[i] ?? `Person ${i}` },
        })),
      },
    ],
  }
}

function render(item: ActivityItem): string {
  return renderToStaticMarkup(
    <ActivityFeed items={[item]} signedIn timeZone="UTC" />,
  )
}

// The faces are the only labelled images in a card, so their labels in source
// order are the pile, left to right.
function pile(html: string): string[] {
  return [...html.matchAll(/role="img" aria-label="([^"]*)"/g)].map((m) => m[1])
}

// Whether the card drew the ellipsis circle, found by the icon it holds rather
// than by counting circles — the faces are circles too.
function hasEllipsis(html: string): boolean {
  return html.includes('lucide-ellipsis')
}

// Each face's z-index in source order, from the inline style the pile sets.
function layers(html: string): number[] {
  return [...html.matchAll(/z-index:(\d+)/g)].map((m) => Number(m[1]))
}

// How many circles in the pile carry the FACE_OUTLINE ring. The ring is a
// theme colour rather than a shape, so counting its class is counting the
// circles cut out of the card — which is the whole of what it does.
function rings(html: string): number {
  return [...html.matchAll(/border-surface/g)].length
}

describe('the face pile (VEN-1046)', () => {
  it('shows a face per person and no ellipsis up to the cap', () => {
    const html = render(card(MAX_NAMES))
    expect(pile(html)).toEqual(NAMES.slice(0, MAX_NAMES))
    expect(hasEllipsis(html)).toBe(false)
  })

  it('caps the pile and adds the ellipsis for one more person', () => {
    const html = render(card(MAX_NAMES + 1))
    expect(pile(html)).toEqual(NAMES.slice(0, MAX_NAMES))
    expect(hasEllipsis(html)).toBe(true)
  })

  // A card the appview resolved fewer names for than it counts people: the
  // ellipsis stands for everyone the pile has no face for, which is what makes
  // "44 going…" and a short pile read as one statement.
  it('counts people it has no face for behind the ellipsis', () => {
    const html = render(card(44, 2))
    expect(pile(html)).toEqual(['Alice', 'Bob'])
    expect(hasEllipsis(html)).toBe(true)
  })

  // The pile overlaps its faces, so paint order is load-bearing: each face has
  // to sit above the one to its right, and the ellipsis under all of them. A
  // single "not the first" layer was enough for two faces and silently wrong
  // for four, where the third would paint over the second.
  it('layers every face above the one to its right', () => {
    const faces = layers(render(card(MAX_NAMES)))
    expect(faces).toHaveLength(MAX_NAMES)
    expect(faces).toEqual([...faces].sort((a, b) => b - a))
    expect(Math.min(...faces)).toBeGreaterThan(0)
  })

  it('keeps the ellipsis circle under the last face', () => {
    const all = layers(render(card(MAX_NAMES + 1)))
    expect(all).toHaveLength(MAX_NAMES + 1)
    expect(all[all.length - 1]).toBe(0)
    expect(all).toEqual([...all].sort((a, b) => b - a))
  })

  // The ellipsis is a circle in the same overlapping stack, so it needs the
  // same ring: without one it reads as a gap where the pile's last disc should
  // be, since every circle to its left is cut out of the card and it is not.
  it('rings the ellipsis circle like a face', () => {
    expect(rings(render(card(MAX_NAMES)))).toBe(MAX_NAMES)
    expect(rings(render(card(MAX_NAMES + 1)))).toBe(MAX_NAMES + 1)
  })
})

describe('an activity card (VEN-1046)', () => {
  // The card states what is happening; acting on it happens on the event page
  // it links to. The like/save/share row that used to sit under the pile is
  // gone, so the only thing on a card a viewer can operate is that link —
  // asserted as "no controls at all" rather than against a list of the ones
  // removed, which would pass again the moment a new one appeared.
  it('carries no control but the event link', () => {
    const html = render(card(44, 2))
    expect(html).not.toMatch(/<button/)
    expect([...html.matchAll(/<a /g)]).toHaveLength(1)
  })

  it('leads with the event’s date, title and account', () => {
    const html = render(card(1))
    const text = html.replace(/<[^>]*>/g, '\n')
    expect(text).toContain('A show')
    expect(text).toContain('The Venue')
    expect(text.toUpperCase()).toContain('DECEMBER')
  })
})
