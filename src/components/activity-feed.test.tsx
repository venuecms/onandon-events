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

// The class list of the first element whose classes include `marker`. Every
// element asserted below is reachable by a class only it carries, which beats
// indexing into the markup — that would move the moment a wrapper appeared.
function classesOf(html: string, marker: string): string[] {
  const found = [...html.matchAll(/class="([^"]*)"/g)]
    .map((m) => m[1].split(' '))
    .find((classes) => classes.includes(marker))
  if (!found) throw new Error(`no element carries ${marker}`)
  return found
}

// VEN-1053. The numbers are read off the App View frame (282:5028, a 328px
// card — this column's own width, not a blow-up of it) and the variables bound
// to it, so each assertion below names the Figma value it holds.
//
// What went wrong before: VEN-1046 measured the type off the render and read
// the frame as this column at 1.65x, which put the title, the account and the
// count on 24px — text-lg — where the frame's own `text-md` variable says 16.
describe('activity card type and spacing match the frame (VEN-1053)', () => {
  // The card alone, without the column's own heading above it — that heading
  // is 24px by the same design, so a whole-feed assertion about 24px would
  // never be able to tell the two apart.
  const html = render(card(44, 2)).replace(/^.*<li /s, '<li ')

  // `text-md` in the file is 16px/700 — Tailwind's `text-base`, since the two
  // already agree and styles.css deliberately does not redeclare 16.
  it('sets the event block and the count on the 16px step', () => {
    expect(classesOf(html, 'group')).toContain('text-base')
    expect(classesOf(html, 'flex-1')).toContain('text-base')
  })

  // The regression this issue is about: 24px is the frame's `text-lg`, which
  // nothing on this card is set in.
  it('sets nothing on the card at 24px', () => {
    expect(html).not.toContain('text-lg')
  })

  // `text-xs` in the file is the 10px/400 step with 2% tracking — `text-meta`
  // here, because Tailwind's own `text-xs` is 12px and would read as a match
  // while setting the line a fifth too large.
  it('sets the date line on the 10px meta step, not Tailwind’s 12px', () => {
    const date = classesOf(html, 'uppercase')
    expect(date).toContain('text-meta')
    expect(date).not.toContain('text-xs')
    // opacity 80 on the frame's text node, over EventWhen's own /70 default.
    expect(date).toContain('text-foreground/80')
  })

  // The frame's text boxes measure 12px at 10px and 19px at 16px — 1.19, the
  // font's own normal. Tailwind's `text-base` would otherwise bring 1.5 with
  // it and set the block 8px taller than the frame's 68.
  it('leads every line at the font’s normal, not Tailwind’s 1.5', () => {
    expect(classesOf(html, 'group')).toContain('leading-[normal]')
    expect(classesOf(html, 'flex-1')).toContain('leading-[normal]')
  })

  // Frame 282:5035 is 68px tall: a 12px date line, 2px under it, then 8px
  // gaps to a 19px title and a 19px account.
  it('stacks the event block on 8px, with 2px under the date line', () => {
    expect(classesOf(html, 'group')).toContain('gap-2')
    expect(classesOf(html, 'uppercase')).toContain('pb-[2px]')
  })

  // Unchanged by this pass, and asserted so the next one cannot drift them:
  // 16px padding and a 16px gap on the card, 12px between the pile and the
  // count, 32px faces overlapping by 8.
  it('keeps the card’s 16/16/12 padding and gaps and its 32px faces', () => {
    expect(classesOf(html, 'p-4')).toContain('gap-4')
    expect(classesOf(html, 'gap-3')).toContain('items-center')
    expect(classesOf(html, '*:not-first:-ml-2')).toContain('isolate')
    expect(html).toContain('size-8')
  })
})
