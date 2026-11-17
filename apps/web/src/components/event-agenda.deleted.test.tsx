// @vitest-environment jsdom
//
// The agenda's half of VEN-1145. A client render, not a static one: the
// deleted set reports nothing to a server snapshot on purpose (the module is
// shared across requests there), so the filter only exists in a document.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import {
  forgetDeletedEvents,
  markEventDeleted,
} from '#/lib/events/deleted-events'
import type { ComponentProps, ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import type { VenueEvent } from '#/lib/events/types'

// A Link outside a RouterProvider throws on its first hook.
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

function event(rkey: string, name: string, startsAt: string): VenueEvent {
  return {
    uri: `at://did:plc:author/community.lexicon.calendar.event/${rkey}`,
    did: 'did:plc:author',
    rkey,
    name,
    createdAt: '2026-09-01T00:00:00.000Z',
    startsAt,
    locations: [{ name: 'Fylkingen' }],
    uris: [],
    tags: [],
    source: 'atproto',
  }
}

// Two days: one with a row beside the deleted one, one with nothing else on it.
const SHARED_DAY = '2026-12-01T20:00:00.000Z'
const ALONE_DAY = '2026-12-02T20:00:00.000Z'
const EVENTS = [
  event('kept', 'Tape loops', SHARED_DAY),
  event('gone', 'Drone night', SHARED_DAY),
  event('only', 'Field recordings', ALONE_DAY),
]

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
})

let root: Root | null = null
let container: HTMLElement | null = null

beforeEach(() => {
  forgetDeletedEvents()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() =>
    root?.render(
      <EventAgenda days={agendaDays('en', EVENTS, 'UTC')} timeZone="UTC" />,
    ),
  )
})

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = null
  container = null
})

function rows(): string[] {
  return [...(container?.querySelectorAll('li') ?? [])].map(
    (li) => li.textContent,
  )
}

function days(): number {
  return container?.querySelectorAll('section').length ?? 0
}

describe('the agenda and an event deleted in this document', () => {
  it('starts with every row', () => {
    expect(rows()).toHaveLength(3)
    expect(days()).toBe(2)
  })

  // The list view has no card to put a placeholder in, and a row is a link to
  // a page that has nothing left to show — so the row goes. Without this,
  // turning Images off after a delete brought the event back as a live row.
  it('drops the row, and redraws without a navigation', () => {
    act(() => markEventDeleted('did:plc:author', 'gone'))

    expect(rows().join(' ')).not.toContain('Drone night')
    expect(rows()).toHaveLength(2)
    // The day it shared keeps its gutter, because something is still on it.
    expect(days()).toBe(2)
  })

  it('drops a day whose last row went with it', () => {
    act(() => markEventDeleted('did:plc:author', 'only'))

    expect(rows()).toHaveLength(2)
    // Or the page keeps a date heading over nothing.
    expect(days()).toBe(1)
  })

  // Collection-blind, like the delete itself: the key is (did, rkey), so a row
  // for another account's event with the same rkey is not this one.
  it('keeps another account’s event of the same rkey', () => {
    act(() => markEventDeleted('did:plc:someone-else', 'gone'))

    expect(rows()).toHaveLength(3)
  })
})
