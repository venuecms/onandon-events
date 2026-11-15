import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentProps, ReactNode } from 'react'
import type { VenueEvent } from '#/lib/events/types'

// The same stand-in event-card.test.tsx uses: a Link outside a
// RouterProvider throws on its first hook, and what these read is the text
// and structure around it.
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params: _params,
    ...rest
  }: { to: string; params?: unknown } & ComponentProps<'a'>): ReactNode => (
    <a href={to} {...rest} />
  ),
}))

const { EventAgenda } = await import('./event-agenda')
const { agendaDays } = await import('#/lib/display')
const { AGENDA_GAP } = await import('#/lib/layout')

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

function render(
  events: VenueEvent[],
  claimedNames?: Map<string, string | null>,
): string {
  return renderToStaticMarkup(
    <EventAgenda
      days={agendaDays('en', events, 'UTC')}
      timeZone="UTC"
      claimedNames={claimedNames}
    />,
  )
}

describe('the agenda list', () => {
  it('prints each day once, as a labelled section', () => {
    const html = render([
      event({ rkey: 'a', name: 'First', startsAt: '2026-09-10T19:00:00Z' }),
      event({ rkey: 'b', name: 'Second', startsAt: '2026-09-10T21:00:00Z' }),
      event({ rkey: 'c', name: 'Third', startsAt: '2026-09-11T19:00:00Z' }),
    ])
    expect(html.match(/Thu 10\.9/g)).toHaveLength(2) // heading + aria-label
    expect(html).toContain('First')
    expect(html).toContain('Second')
    expect(html).toContain('Third')
    expect(html.match(/<section/g)).toHaveLength(2)
  })

  it('adds the time but not the date — the gutter is the date', () => {
    const html = render([
      event({
        startsAt: '2026-09-10T19:00:00Z',
        endsAt: '2026-09-10T22:00:00Z',
      }),
    ])
    expect(html).toContain('19:00–22:00')
    // formatDateLine's full "THURSDAY 10 SEPTEMBER 2026" is what the card
    // carries; repeating it on every row of a day-keyed list is noise.
    expect(html).not.toContain('SEPTEMBER')
  })

  it('still spells out an end that falls on a later day', () => {
    // The one case a day gutter hides, which is why the row keeps
    // formatTimeRange rather than printing a bare start time.
    const html = render([
      event({
        startsAt: '2026-09-10T19:00:00Z',
        endsAt: '2026-09-12T02:00:00Z',
      }),
    ])
    expect(html).toContain('12 SEPTEMBER')
  })

  it('names the venue, and ticks it only where the surface knows', () => {
    const events = [event({ startsAt: '2026-09-10T19:00:00Z' })]
    expect(render(events)).not.toContain('verified venue')
    // Claimed under no name of its own: the line is still the room, so the
    // tick stays off (venueLine's rule).
    expect(render(events, new Map([['did:plc:venue', null]]))).not.toContain(
      'verified venue',
    )
    expect(render(events, new Map([['did:plc:venue', 'Fylkingen']]))).toContain(
      'Fylkingen is a verified venue',
    )
  })

  it('prefers the sidecar venue name to the room the event is in', () => {
    // locations[] names the room a venue booked; venueName is the venue
    // (VEN-1027). The card makes the same choice through the same helper
    // (venueLine), so the two lists cannot disagree about who put an event
    // on.
    const html = render([
      event({
        startsAt: '2026-09-10T19:00:00Z',
        venueName: 'Inkonst',
        locations: [{ name: 'Stora scenen' }],
      }),
    ])
    expect(html).toContain('Inkonst')
    expect(html).not.toContain('Stora scenen')
  })

  it('renders an event with no venue and no time', () => {
    const html = render([event({ locations: [] })])
    expect(html).toContain('A show')
    expect(html).toContain('Date TBC')
  })

  it('renders nothing for no days', () => {
    expect(render([])).toBe(`<div class="flex flex-col ${AGENDA_GAP}"></div>`)
  })

  // VEN-1127. Saved mostly holds one event per day, so its rows were spaced by
  // the step between days; the For You feed in the same component packs several
  // into one day, and that inner step was a quarter of it — two surfaces built
  // from EventAgenda that did not read as the same list. One value for both.
  it('steps between the rows of a day exactly as it steps between days', () => {
    const html = render([
      event({ rkey: 'a', name: 'First', startsAt: '2026-09-10T19:00:00Z' }),
      event({ rkey: 'b', name: 'Second', startsAt: '2026-09-10T21:00:00Z' }),
      event({ rkey: 'c', name: 'Third', startsAt: '2026-09-11T19:00:00Z' }),
    ])
    // The rows of a day, and the days themselves. AGENDA_COLUMNS' own gap-2 is
    // the below-sm stack of the gutter over the rows, a different axis.
    expect(html.match(/<ul class="flex flex-col gap-6">/g)).toHaveLength(2)
    expect(html).toContain(`<div class="flex flex-col ${AGENDA_GAP}">`)
  })
})
