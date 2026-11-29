import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MAX_NAMES } from '#/lib/activity/types'
import type { ComponentProps, ReactNode } from 'react'
import type { ActivityItem } from '#/lib/activity/types'

// A Link outside a RouterProvider throws; an anchor stands in, with the router's own props pulled out.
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

// The faces are the only labelled images, so their labels in source order are the pile.
function pile(html: string): string[] {
  return [...html.matchAll(/role="img" aria-label="([^"]*)"/g)].map((m) => m[1])
}

// By its icon: the faces are circles too.
function hasEllipsis(html: string): boolean {
  return html.includes('lucide-ellipsis')
}

function layers(html: string): number[] {
  return [...html.matchAll(/z-index:(\d+)/g)].map((m) => Number(m[1]))
}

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

  it('counts people it has no face for behind the ellipsis', () => {
    const html = render(card(44, 2))
    expect(pile(html)).toEqual(['Alice', 'Bob'])
    expect(hasEllipsis(html)).toBe(true)
  })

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

  it('rings the ellipsis circle like a face', () => {
    expect(rings(render(card(MAX_NAMES)))).toBe(MAX_NAMES)
    expect(rings(render(card(MAX_NAMES + 1)))).toBe(MAX_NAMES + 1)
  })
})

describe('an activity card (VEN-1046)', () => {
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

function classesOf(html: string, marker: string): string[] {
  const found = [...html.matchAll(/class="([^"]*)"/g)]
    .map((m) => m[1].split(' '))
    .find((classes) => classes.includes(marker))
  if (!found) throw new Error(`no element carries ${marker}`)
  return found
}

describe('activity card type and spacing match the frame (VEN-1053)', () => {
  // The card alone: the column heading above it is 24px by design.
  const html = render(card(44, 2)).replace(/^.*<li /s, '<li ')

  it('sets the event block and the count on the 16px step', () => {
    expect(classesOf(html, 'group')).toContain('text-base')
    expect(classesOf(html, 'flex-1')).toContain('text-base')
  })

  it('sets nothing on the card at 24px', () => {
    expect(html).not.toContain('text-lg')
  })

  it('sets the date line on the 10px meta step, not Tailwind’s 12px', () => {
    const date = classesOf(html, 'uppercase')
    expect(date).toContain('text-meta')
    expect(date).not.toContain('text-xs')
    expect(date).toContain('text-foreground/80')
  })

  it('leads every line at the font’s normal, not Tailwind’s 1.5', () => {
    expect(classesOf(html, 'group')).toContain('leading-[normal]')
    expect(classesOf(html, 'flex-1')).toContain('leading-[normal]')
  })

  it('stacks the event block on 8px, with 2px under the date line', () => {
    expect(classesOf(html, 'group')).toContain('gap-2')
    expect(classesOf(html, 'uppercase')).toContain('pb-[2px]')
  })

  it('keeps the card’s 16/16/12 padding and gaps and its 32px faces', () => {
    expect(classesOf(html, 'p-4')).toContain('gap-4')
    expect(classesOf(html, 'gap-3')).toContain('items-center')
    expect(classesOf(html, '*:not-first:-ml-2')).toContain('isolate')
    expect(html).toContain('size-8')
  })
})
