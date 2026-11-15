import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENDA_COLUMNS, EVENT_GRID } from '#/lib/layout'
import { en } from '#/lib/i18n/messages/en'
import type { ComponentProps, ComponentType, ReactNode } from 'react'
import type { FeedView } from '#/lib/curation/feed-view'
import type { SavedPayload } from '#/lib/curation/functions'
import type { VenueEvent } from '#/lib/events/types'

// The same stand-ins the login and welcome suites use for a route module: a
// Link outside a RouterProvider throws on its first hook, and the route's own
// options object is the component holder.
vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => opts,
  rootRouteId: '__root__',
  useLoaderData: () => ({ did: 'did:plc:viewer' }),
  useRouter: () => ({ invalidate: vi.fn() }),
  Link: ({
    to,
    params: _params,
    search: _search,
    ...rest
  }: {
    to: string
    params?: unknown
    search?: unknown
  } & ComponentProps<'a'>): ReactNode => <a href={to} {...rest} />,
}))

// The payload the body renders, standing in for the bookmark walk.
let payload: SavedPayload
vi.mock('@tanstack/react-query', () => ({
  useSuspenseQuery: () => ({ data: payload }),
}))
// Not for its own sake, but because the real module pulls the server functions
// in behind it.
vi.mock('#/lib/curation/queries', () => ({ savedQuery: () => ({}) }))

// The setting under test, as the account menu leaves it. Mocked rather than
// written to `document.cookie`: there is no document here, and what this suite
// is about is what the page does with the answer.
let view: FeedView
vi.mock('#/lib/curation/feed-view', () => ({
  useFeedView: () => ({ view, setView: vi.fn() }),
  DEFAULT_FEED_VIEW: 'grid',
}))

const { Route } = await import('./saved')
const Saved = (Route as unknown as { component: ComponentType }).component
const SavedPending = (Route as unknown as { pendingComponent: ComponentType })
  .pendingComponent

const NOW = new Date()

function at(dayOffset: number): string {
  const d = new Date(NOW)
  d.setUTCDate(d.getUTCDate() + dayOffset)
  return d.toISOString()
}

function event(overrides: Partial<VenueEvent>): VenueEvent {
  return {
    uri: `at://did:plc:venue/community.lexicon.calendar.event/${overrides.rkey ?? '1'}`,
    did: 'did:plc:venue',
    rkey: '1',
    name: 'A show',
    createdAt: '2026-09-01T00:00:00.000Z',
    locations: [{ name: 'Fylkingen' }],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

function saved(items: VenueEvent[]): SavedPayload {
  return {
    signedIn: true,
    did: 'did:plc:viewer',
    items,
    unavailable: 0,
    complete: true,
    degraded: false,
    claimedVenues: [],
  }
}

// Ascending by start with history at the front, which is the order composeSaved
// hands over.
const ITEMS = [
  event({ rkey: 'long-ago', name: 'Long ago', startsAt: at(-120) }),
  event({ rkey: 'soon', name: 'Coming up', startsAt: at(2) }),
]

beforeEach(() => {
  view = 'grid'
  payload = saved(ITEMS)
})

describe('the Saved page', () => {
  it('draws the card grid when images are on', () => {
    // VEN-1127: Saved was the one surface that stayed a text list whatever the
    // setting said.
    const html = renderToStaticMarkup(<Saved />)
    expect(html).toContain(EVENT_GRID)
    expect(html).not.toContain(AGENDA_COLUMNS)
  })

  it('draws the agenda when images are off', () => {
    view = 'list'
    const html = renderToStaticMarkup(<Saved />)
    expect(html).toContain(AGENDA_COLUMNS)
    expect(html).not.toContain(EVENT_GRID)
  })

  it('opens on what is coming in either shape', () => {
    // composeSaved sorts ascending by start, so a viewer with any history would
    // otherwise land on the oldest thing they ever saved.
    for (const shape of ['grid', 'list'] as const) {
      view = shape
      const html = renderToStaticMarkup(<Saved />)
      expect(html.indexOf('Coming up'), shape).toBeLessThan(
        html.indexOf('Long ago'),
      )
    }
  })

  it('says where the list turns around into the past', () => {
    const html = renderToStaticMarkup(<Saved />)
    expect(html).toContain(en['when.earlier'])
  })

  it('says which year a day in another one belongs to', () => {
    // A saved list holds events from any year, and the gutter prints "10.9".
    // The suffix is the whole of the clock this page hands down, and it was
    // dropped once already, silently.
    view = 'list'
    payload = saved([
      event({ rkey: 'ages', name: 'Ages ago', startsAt: at(-400) }),
    ])
    expect(renderToStaticMarkup(<Saved />)).toMatch(
      /<h3[^>]*>[^<]*\d+\.\d+\.\d{2}<\/h3>/,
    )
  })

  it('keeps the note about what the list covers in either shape', () => {
    // It sits in the row the calendar export shares, above whichever shape
    // follows, and "every" is a claim the page has to keep making.
    for (const shape of ['grid', 'list'] as const) {
      view = shape
      const html = renderToStaticMarkup(<Saved />)
      expect(html, shape).toContain(en['saved.scopeComplete'])
    }
  })

  it('shapes its stand-in to the same setting', () => {
    // A card-grid placeholder that resolves into a text list is the shape swap
    // the cookie behind the setting exists to prevent.
    expect(renderToStaticMarkup(<SavedPending />)).toContain(EVENT_GRID)
    view = 'list'
    expect(renderToStaticMarkup(<SavedPending />)).toContain(AGENDA_COLUMNS)
  })

  it('still reports an unreadable walk instead of an empty list', () => {
    payload = { ...saved([]), degraded: true }
    const html = renderToStaticMarkup(<Saved />)
    expect(html).toContain(en['saved.loadError'])
    expect(html).not.toContain(EVENT_GRID)
  })

  it('still offers somewhere to go when nothing is saved', () => {
    payload = saved([])
    const html = renderToStaticMarkup(<Saved />)
    expect(html).toContain(en['saved.empty'])
    expect(html).toContain('href="/events"')
  })
})
