import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentProps, ReactNode } from 'react'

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
  const states: [string, { pending?: boolean; degraded?: boolean }][] = [
    ['empty', {}],
    ['pending', { pending: true }],
    ['degraded', { degraded: true }],
  ]

  it.each(states)('offers no way to dismiss itself (%s)', (_name, props) => {
    const html = renderToStaticMarkup(
      <ActivityFeed items={[]} signedIn={false} timeZone="UTC" {...props} />,
    )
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
    const column = read('components', 'activity-column.tsx')
    expect(column).not.toContain('Show activity')
    expect(column).not.toContain('onClosedChange')
    expect(column).not.toMatch(/\bclosed[?:=]/)
  })

  it('persists no dismissal to the device', () => {
    expect(read('lib', 'activity', 'use-activity-column.ts')).not.toContain(
      'activity-feed-closed',
    )
  })
})

describe('the follow suggestions panel', () => {
  it('offers no way to dismiss itself', () => {
    const rail = read('components', 'discovery-rail.tsx')
    expect(rail).toContain('FollowSuggestionsSkeleton')
    expect(rail).not.toContain('XIcon')
    expect(rail).not.toMatch(/aria-label="[^"]*[Hh]ide/)
  })
})
