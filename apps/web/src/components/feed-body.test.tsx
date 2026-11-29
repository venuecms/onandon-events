import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  AGENDA_COLUMNS,
  LANDING_FEED_GRID,
  TITLELESS_COLUMN_OFFSET,
} from '#/lib/layout'
import { isPastSection, whenSections } from '#/lib/display'
import { en } from '#/lib/i18n/messages/en'
import type { WhenSection } from '#/lib/display'
import type { ComponentProps, ReactNode } from 'react'
import type { VenueEvent } from '#/lib/events/types'

vi.mock('@tanstack/react-router', () => ({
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

const { FeedBody } = await import('./feed-body')
const { EventAgenda } = await import('./event-agenda')
const { agendaDays } = await import('#/lib/display')

const NOW = new Date('2026-10-03T12:00:00Z')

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

const SECTIONS = whenSections(
  [
    event({
      rkey: 'tonight',
      name: 'Tonight',
      startsAt: '2026-10-03T20:00:00Z',
    }),
    event({
      rkey: 'friday',
      name: 'On Friday',
      startsAt: '2026-10-09T20:00:00Z',
    }),
  ],
  NOW,
  'UTC',
)

const WITH_PAST = whenSections(
  [
    event({
      rkey: 'tonight',
      name: 'Tonight',
      startsAt: '2026-10-03T20:00:00Z',
    }),
    event({
      rkey: 'gone',
      name: 'Already gone',
      startsAt: '2026-10-01T20:00:00Z',
    }),
  ],
  NOW,
  'UTC',
)

function render(
  view: 'grid' | 'list',
  aside?: ReactNode,
  sections: WhenSection[] = SECTIONS,
): string {
  return renderToStaticMarkup(
    <FeedBody
      view={view}
      sections={sections}
      timeZone="UTC"
      now={NOW}
      gridClassName={LANDING_FEED_GRID}
      claimedNames={new Map()}
      aside={aside}
      renderItem={(card) => <div data-slot="feed-card">{card.name}</div>}
    />,
  )
}

describe('the For You feed body', () => {
  it('draws the card grid the feed has always drawn', () => {
    const html = render('grid')
    expect(html).toContain(LANDING_FEED_GRID)
    expect(html.match(/data-slot="feed-card"/g)).toHaveLength(2)
    expect(html).not.toContain(AGENDA_COLUMNS)
  })

  it('draws the Saved page’s agenda in list view, from the same sections', () => {
    const html = render('list')
    expect(html).toContain(AGENDA_COLUMNS)
    expect(html).toContain('Tonight')
    expect(html).toContain('On Friday')
    expect(html).toContain('Sat 3.10')
    expect(html).toContain('Fri 9.10')
    expect(html).not.toContain(LANDING_FEED_GRID)
    expect(html).not.toContain('data-slot="feed-card"')
  })

  it('draws the same list Saved draws, row for row', () => {
    const feed = render('list')
    const saved = renderToStaticMarkup(
      <EventAgenda
        days={agendaDays(
          'en',
          SECTIONS.flatMap((s) => s.items),
          'UTC',
          NOW,
        )}
        timeZone="UTC"
        claimedNames={new Map()}
      />,
    )
    expect(feed).toContain(saved)
  })

  it('ticks the same venues in both shapes', () => {
    const claimed = new Map([['did:plc:venue', 'Fylkingen']])
    const ticked = (view: 'grid' | 'list') =>
      renderToStaticMarkup(
        <FeedBody
          view={view}
          sections={SECTIONS}
          timeZone="UTC"
          now={NOW}
          gridClassName={LANDING_FEED_GRID}
          claimedNames={claimed}
        />,
      ).match(/aria-label="[^"]*Fylkingen[^"]*"/g)
    expect(ticked('list')).toHaveLength(2)
    expect(ticked('grid')).toHaveLength(2)
  })

  it('keeps the heading aside on the page in both shapes', () => {
    const aside = <span data-slot="feed-aside" />
    expect(render('grid', aside)).toContain('data-slot="feed-aside"')
    expect(render('list', aside)).toContain('data-slot="feed-aside"')
  })

  it('says where the list turns around into the past', () => {
    const html = render('list', undefined, WITH_PAST)
    expect(html).toContain(en['when.earlier'])
    expect(html.match(/<h2/g)).toHaveLength(1)
    expect(html.indexOf('Sat 3.10')).toBeLessThan(
      html.indexOf(en['when.earlier']),
    )
    expect(html.indexOf(en['when.earlier'])).toBeLessThan(
      html.indexOf('Thu 1.10'),
    )
  })

  it('wears a titleless track’s offset in list view only', () => {
    const offset = (view: 'grid' | 'list') =>
      renderToStaticMarkup(
        <FeedBody
          view={view}
          sections={SECTIONS}
          timeZone="UTC"
          now={NOW}
          gridClassName={LANDING_FEED_GRID}
          titleless={TITLELESS_COLUMN_OFFSET}
        />,
      ).includes(TITLELESS_COLUMN_OFFSET)
    expect(offset('list')).toBe(true)
    expect(offset('grid')).toBe(false)
  })

  it('drops the offset once the agenda heads itself', () => {
    const html = renderToStaticMarkup(
      <FeedBody
        view="list"
        sections={WITH_PAST.filter(isPastSection)}
        timeZone="UTC"
        now={NOW}
        gridClassName={LANDING_FEED_GRID}
        titleless={TITLELESS_COLUMN_OFFSET}
      />,
    )
    expect(html).toContain(en['when.earlier'])
    expect(html).not.toContain(TITLELESS_COLUMN_OFFSET)
  })

  it('heads nothing when the whole list is still to come', () => {
    const html = render('list')
    expect(html).not.toContain('<h2')
  })

  it('heads the past half even when it is the only half', () => {
    const html = render('list', undefined, WITH_PAST.filter(isPastSection))
    expect(html).toContain(en['when.earlier'])
  })

  it('draws nothing but the aside for a feed with no sections', () => {
    const html = renderToStaticMarkup(
      <FeedBody
        view="list"
        sections={[]}
        timeZone="UTC"
        now={NOW}
        gridClassName={LANDING_FEED_GRID}
        claimedNames={new Map()}
      />,
    )
    expect(html).not.toContain(AGENDA_COLUMNS)
  })
})
