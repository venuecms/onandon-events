import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EventFilters } from './event-filters'
import {
  ActivityItemsSkeleton,
  ActivitySkeleton,
  AgendaSkeleton,
  EventDetailSkeleton,
  EventGridSkeleton,
  FeedSkeleton,
  FollowSuggestionsSkeleton,
  ForYouSkeleton,
  MapSkeleton,
  PageSkeleton,
  TextLinesSkeleton,
  TopicCloudSkeleton,
  VenueSkeleton,
} from './skeletons'
import {
  ACTIVITY_CARD_SURFACE,
  ACTIVITY_COLUMN_ASIDE,
  COLUMN_TITLE_GAP,
  DISCOVERY_RAIL_ASIDE,
  EVENT_CARD_BOX,
  EVENT_CARD_SURFACE,
  AGENDA_COLUMNS,
  EVENT_DETAIL_COLUMNS,
  EVENT_GRID,
  LANDING_COLUMNS,
  LANDING_FEED_GRID,
  MAP_FRAME,
  RAIL_PANEL,
  TITLELESS_COLUMN_OFFSET,
  VENUE_COLUMNS,
  VENUE_FEED_GRID,
} from '#/lib/layout'
import { MAX_SUGGESTIONS } from '#/lib/onboarding/suggestions'
import type { ReactElement } from 'react'

const SKELETONS: Array<[string, ReactElement]> = [
  ['PageSkeleton', <PageSkeleton />],
  ['FeedSkeleton', <FeedSkeleton />],
  ['ForYouSkeleton', <ForYouSkeleton />],
  ['ActivitySkeleton', <ActivitySkeleton />],
  ['MapSkeleton', <MapSkeleton />],
  ['EventDetailSkeleton', <EventDetailSkeleton />],
  ['VenueSkeleton', <VenueSkeleton />],
  ['EventGridSkeleton', <EventGridSkeleton />],
  ['AgendaSkeleton', <AgendaSkeleton />],
]

const PANEL_SKELETONS: Array<[string, ReactElement]> = [
  ['ActivityItemsSkeleton', <ActivityItemsSkeleton />],
  ['FollowSuggestionsSkeleton', <FollowSuggestionsSkeleton />],
  ['TopicCloudSkeleton', <TopicCloudSkeleton />],
]

describe('page skeletons', () => {
  it.each(SKELETONS)('%s announces itself exactly once', (_name, element) => {
    const html = renderToStaticMarkup(element)
    expect(html.match(/role="status"/g)).toHaveLength(1)
    expect(html).toMatch(/class="sr-only">Loading [^<]+<\/span>/)
  })

  it.each(SKELETONS)('%s hides its placeholder bars', (_name, element) => {
    const html = renderToStaticMarkup(element)
    const text = html.replace(/<[^>]*>/g, '').trim()
    expect(text).toMatch(/^Loading [^<]+$/)
  })

  it('the event grid skeleton lays out on the real grid', () => {
    const html = renderToStaticMarkup(<EventGridSkeleton count={4} />)
    expect(html).toContain(EVENT_GRID)
    expect(html).toContain(EVENT_CARD_BOX)
    expect(html).toContain(EVENT_CARD_SURFACE)
    expect(html.match(/data-slot="event-card-skeleton"/g)).toHaveLength(4)
  })

  it('the event grid skeleton reserves the day heading too', () => {
    const html = renderToStaticMarkup(<EventGridSkeleton count={4} />)
    expect(html).toContain(`flex flex-col ${COLUMN_TITLE_GAP}`)
    const heading = html.match(/class="[^"]*animate-pulse[^"]*"/)
    expect(heading?.index).toBeLessThan(html.indexOf(EVENT_GRID))
  })

  it('the event grid skeleton spends a titleless offset the way the feed does', () => {
    const offset = (view: 'grid' | 'list') =>
      renderToStaticMarkup(
        <EventGridSkeleton view={view} titleless={TITLELESS_COLUMN_OFFSET} />,
      ).includes(TITLELESS_COLUMN_OFFSET)
    expect(offset('list')).toBe(true)
    expect(offset('grid')).toBe(false)
  })

  it.each(SKELETONS)('%s draws bars you can see', (_name, element) => {
    const html = renderToStaticMarkup(element)
    const bars = html.match(/class="[^"]*animate-pulse[^"]*"/g) ?? []
    expect(bars.length).toBeGreaterThan(0)
    for (const bar of bars) {
      expect(bar, 'a bar is filled with its own surface').not.toMatch(
        /\bbg-(muted|card|background)\b/,
      )
    }
  })

  it('the feed skeleton stands in for a full first page', () => {
    const html = renderToStaticMarkup(<FeedSkeleton />)
    expect(html).toContain(EVENT_GRID)
    expect(
      (html.match(/data-slot="event-card-skeleton"/g) ?? []).length,
    ).toBeGreaterThanOrEqual(8)
  })

  it('stands in for the shape the viewer actually reads', () => {
    for (const [name, element] of [
      ['FeedSkeleton', <FeedSkeleton view="list" />],
      ['VenueSkeleton', <VenueSkeleton view="list" />],
      ['EventGridSkeleton', <EventGridSkeleton view="list" />],
      ['AgendaSkeleton', <AgendaSkeleton view="list" />],
    ] as Array<[string, ReactElement]>) {
      const html = renderToStaticMarkup(element)
      expect(html, name).toContain(AGENDA_COLUMNS)
      expect(html, name).not.toContain('data-slot="event-card-skeleton"')
    }
  })

  it('the saved skeleton stands in for cards once images are on', () => {
    const html = renderToStaticMarkup(<AgendaSkeleton view="grid" />)
    expect(html).toContain(EVENT_GRID)
    expect(html).toContain('data-slot="event-card-skeleton"')
    expect(html).not.toContain(AGENDA_COLUMNS)
  })

  it('the feed skeleton reserves the filter row the real bar fills', () => {
    const skeleton = renderToStaticMarkup(<FeedSkeleton />)
    const bar = renderToStaticMarkup(
      <EventFilters search={{}} onApply={() => {}} />,
    )
    expect(bar).not.toContain('sm:w-44')
    expect(skeleton).not.toContain('sm:w-44')
    expect(bar).toContain('sm:min-w-48')
    expect(skeleton).toContain('sm:min-w-48')
    expect(bar).not.toContain('type="submit"')
    expect(skeleton).not.toContain('sm:w-20')
  })

  it('the event page skeleton keeps the two-column body grid', () => {
    expect(renderToStaticMarkup(<EventDetailSkeleton />)).toContain(
      EVENT_DETAIL_COLUMNS,
    )
  })

  it('the map skeleton reserves the map frame', () => {
    expect(renderToStaticMarkup(<MapSkeleton />)).toContain(MAP_FRAME)
  })

  it('a streamed text line announces nothing of its own', () => {
    const html = renderToStaticMarkup(<TextLinesSkeleton widths={['w-64']} />)
    expect(html).not.toContain('role="status"')
    expect(html).toContain('aria-hidden')
    expect(html.replace(/<[^>]*>/g, '')).toBe('')
  })

  it('the For You skeleton keeps the landing page column grid', () => {
    const html = renderToStaticMarkup(<ForYouSkeleton />)
    expect(html).toContain(LANDING_COLUMNS)
    expect(html).toContain(LANDING_FEED_GRID)
    expect(html).not.toContain(EVENT_GRID)
  })

  it('the For You skeleton fills all three of those tracks', () => {
    const html = renderToStaticMarkup(<ForYouSkeleton />)
    expect(html).toContain(ACTIVITY_COLUMN_ASIDE)
    expect(html).toContain(DISCOVERY_RAIL_ASIDE)
    expect(html).toContain(ACTIVITY_CARD_SURFACE)
    expect(html).toContain(RAIL_PANEL)
  })

  it.each(PANEL_SKELETONS)(
    '%s leaves the announcing to the section around it',
    (_name, element) => {
      const html = renderToStaticMarkup(element)
      expect(html).not.toContain('role="status"')
      expect(html).toMatch(/class="sr-only">Loading [^<]+<\/span>/)
      expect(html.replace(/<[^>]*>/g, '').trim()).toMatch(/^Loading [^<]+$/)
    },
  )

  it.each(PANEL_SKELETONS)('%s draws bars you can see', (_name, element) => {
    const html = renderToStaticMarkup(element)
    const bars = html.match(/class="[^"]*animate-pulse[^"]*"/g) ?? []
    expect(bars.length).toBeGreaterThan(0)
    for (const bar of bars) {
      expect(bar, 'a bar is filled with its own surface').not.toMatch(
        /\bbg-(muted|card|background)\b/,
      )
    }
  })

  it('the activity items skeleton stands in for cards, not for a line of text', () => {
    const html = renderToStaticMarkup(<ActivityItemsSkeleton rows={3} />)
    expect(html).toContain(ACTIVITY_CARD_SURFACE)
    expect(html.match(/data-slot="activity-card-skeleton"/g)).toHaveLength(3)
    expect(html).not.toContain('Activity Feed')
  })

  it('the follow suggestions skeleton reserves the rail panel', () => {
    const html = renderToStaticMarkup(<FollowSuggestionsSkeleton rows={2} />)
    expect(html).toContain(RAIL_PANEL)
    expect(html.match(/data-slot="rail-suggestion-skeleton"/g)).toHaveLength(2)
  })

  it('reserves a full panel of suggestions, and the same activity column twice', () => {
    const rail = renderToStaticMarkup(<FollowSuggestionsSkeleton />)
    expect(rail.match(/data-slot="rail-suggestion-skeleton"/g)).toHaveLength(
      MAX_SUGGESTIONS,
    )
    const landing = renderToStaticMarkup(<ForYouSkeleton />)
    const column = renderToStaticMarkup(<ActivityItemsSkeleton />)
    const count = (html: string) =>
      html.match(/data-slot="activity-card-skeleton"/g)?.length ?? 0
    expect(count(landing)).toBe(count(column))
    expect(count(landing)).toBeGreaterThan(0)
    expect(landing.match(/data-slot="rail-suggestion-skeleton"/g)).toHaveLength(
      MAX_SUGGESTIONS,
    )
  })

  it('draws the rail track for the viewer the page under it has', () => {
    const signedIn = renderToStaticMarkup(<ForYouSkeleton follows />)
    const signedOut = renderToStaticMarkup(<ForYouSkeleton follows={false} />)
    const rows = (html: string) =>
      html.slice(html.indexOf('data-slot="rail-suggestion-skeleton"'))
    expect(rows(signedIn)).toContain('h-9 w-20')
    expect(rows(signedOut)).not.toContain('h-9 w-20')
    expect(signedIn).toContain('rounded-chip h-7')
    expect(signedOut).toContain('rounded-chip h-5')
    expect(renderToStaticMarkup(<TopicCloudSkeleton />)).toContain(
      'rounded-chip h-5',
    )
  })

  it('the venue skeleton keeps the venue page’s two tracks', () => {
    const html = renderToStaticMarkup(<VenueSkeleton />)
    expect(html).toContain(VENUE_COLUMNS)
    expect(html).not.toContain(LANDING_COLUMNS)
    expect(html).toContain(VENUE_FEED_GRID)
    expect(html).not.toContain(EVENT_GRID)
  })
})
