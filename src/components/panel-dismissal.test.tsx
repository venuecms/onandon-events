import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentProps, ReactNode } from 'react'

// VEN-1062: the activity feed and the follow suggestions each carried a ✕,
// and dismissing either was a one-way door. The rail's panel came back only
// on the next mount of a column that is `hidden xl:flex`, and the activity
// column's closed state was written to the device, so nothing short of
// clearing localStorage brought that one back at all — the "Show activity"
// button it left behind was the only way, and it only existed on the two
// pages that draw the column. Neither panel is dismissible now, and these
// guards are what keep the controls from coming back.
//
// Half render and half source-read, because the two panels are reachable in
// different ways: ActivityFeed takes its states as props, where
// FollowSuggestions is private to a rail that fetches its own rows behind a
// media query. The ✕ lived in a header the feed renders in every state, so
// rendering those states is the stronger check where it is available.

// A Link outside a RouterProvider throws on its first hook, and the empty and
// degraded panels this renders hold no links anyway — the stand-in is for the
// module's import, not for anything under test.
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params: _params,
    ...rest
  }: {
    to: string
    params?: unknown
  } & ComponentProps<'a'>): ReactNode => <a href={to} {...rest} />,
}))

const { ActivityFeed } = await import('./activity-feed')

const SRC = resolve(__dirname, '..')

function read(...parts: string[]): string {
  return readFileSync(join(SRC, ...parts), 'utf8')
}

describe('ActivityFeed', () => {
  // Every state that paints the header the ✕ used to sit in.
  const states: [string, { pending?: boolean; degraded?: boolean }][] = [
    ['empty', {}],
    ['pending', { pending: true }],
    ['degraded', { degraded: true }],
  ]

  it.each(states)('offers no way to dismiss itself (%s)', (_name, props) => {
    const html = renderToStaticMarkup(
      <ActivityFeed items={[]} signedIn={false} timeZone="UTC" {...props} />,
    )
    // The heading stays — this is about the control beside it, not the header.
    expect(html).toContain('Activity Feed')
    expect(html).not.toContain('<button')
    expect(html).not.toMatch(/aria-label="[^"]*[Hh]ide/)
  })

  it('takes no close handler, so no caller can put one back', () => {
    expect(read('components', 'activity-feed.tsx')).not.toContain('onClose')
  })
})

describe('the activity column', () => {
  it('has no collapsed state to render, and no button back out of one', () => {
    // Both halves went together: with nothing to close there is nothing to
    // reopen, and a "Show activity" button standing in for a column that is
    // always open would be a control for a state that cannot be reached.
    // The prop and the control, not the word: a comment in that module is
    // free to say what used to be there, and it does.
    const column = read('components', 'activity-column.tsx')
    expect(column).not.toContain('Show activity')
    expect(column).not.toContain('onClosedChange')
    expect(column).not.toMatch(/\bclosed[?:=]/)
  })

  it('persists no dismissal to the device', () => {
    // The stored preference had to go with the ✕ that set it, or a viewer who
    // closed the column before this change would keep a collapsed column with
    // nothing left to reopen it.
    expect(read('lib', 'activity', 'use-activity-column.ts')).not.toContain(
      'activity-feed-closed',
    )
  })
})

describe('the follow suggestions panel', () => {
  it('offers no way to dismiss itself', () => {
    // Private to DiscoveryRail, which fetches its own rows behind
    // DISCOVERY_RAIL_MEDIA, so this is read rather than rendered. The rail's
    // only ✕ was this panel's.
    const rail = read('components', 'discovery-rail.tsx')
    expect(rail).toContain('Follow Suggestions')
    expect(rail).not.toContain('XIcon')
    expect(rail).not.toMatch(/aria-label="[^"]*[Hh]ide/)
  })
})
