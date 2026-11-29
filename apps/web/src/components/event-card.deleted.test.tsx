// @vitest-environment jsdom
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
import { en } from '#/lib/i18n/messages/en'
import {
  forgetDeletedEvents,
  markEventDeleted,
} from '#/lib/events/deleted-events'
import type { ComponentProps, ReactNode } from 'react'
import type { Root } from 'react-dom/client'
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

vi.mock('#/lib/events/use-delete-event', async () => {
  // Aliased: the hoisted factory cannot reach the top-level binding and must
  // not shadow it.
  const { markEventDeleted: mark } = await import('#/lib/events/deleted-events')
  return {
    useEventDelete: (did: string, rkey: string) => ({
      pending: false,
      error: null,
      remove: () => {
        mark(did, rkey)
        return Promise.resolve()
      },
      forget: () => {},
    }),
  }
})

const { EventCard } = await import('./event-card')

const EVENT: VenueEvent = {
  uri: 'at://did:plc:author/community.lexicon.calendar.event/show',
  did: 'did:plc:author',
  rkey: 'show',
  name: 'Drone night',
  createdAt: '2026-11-01T00:00:00.000Z',
  startsAt: '2026-12-01T20:00:00.000Z',
  tags: ['punk'],
  locations: [{ name: 'The Venue' }],
  uris: [],
  source: 'atproto',
}

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
})

let root: Root | null = null
let container: HTMLElement | null = null

beforeEach(() => {
  forgetDeletedEvents()
})

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = null
  container = null
})

// jsdom ships no PointerEvent and Radix opens on `pointerdown`; React routes a
// MouseEvent carrying the pointer fields.
function pointer(el: HTMLElement, type: string) {
  const event = new MouseEvent(type, { bubbles: true, button: 0 })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  Object.defineProperty(event, 'pointerType', { value: 'mouse' })
  act(() => void el.dispatchEvent(event))
}

function card(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[data-slot="event-card"]')
  if (!el) throw new Error('no card in the document')
  return el
}

function render(): void {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() =>
    root?.render(
      <EventCard event={EVENT} timeZone="UTC" viewerDid={EVENT.did} />,
    ),
  )
}

function deleteIt(): void {
  const trigger = card().querySelector<HTMLButtonElement>(
    '[aria-haspopup="menu"]',
  )
  if (!trigger) throw new Error('the card drew no menu')
  pointer(trigger, 'pointerdown')
  const row = document.querySelector<HTMLElement>('[role="menuitem"]')
  if (!row) throw new Error('the menu drew no row')
  act(() => row.click())
  const confirm = [
    ...(document.querySelector('[role="dialog"]')?.querySelectorAll('button') ??
      []),
  ].find((b) => b.textContent === en['eventMenu.confirm'])
  if (!confirm) throw new Error('the row asked no question')
  act(() => confirm.click())
}

describe('a card whose event the author deleted', () => {
  it('keeps the slot, and says the event is gone', () => {
    render()
    expect(card().textContent).toContain('Drone night')

    deleteIt()

    const deleted = card()
    expect(deleted.textContent).toBe(en['eventMenu.deleted'])
    expect(deleted.textContent).not.toContain('Drone night')
    expect(deleted.querySelector('[aria-haspopup="menu"]')).toBeNull()
    expect(document.querySelectorAll('[data-slot="event-card"]')).toHaveLength(
      1,
    )
  })

  it('stays deleted when the surface redraws it', () => {
    render()
    deleteIt()
    expect(card().textContent).toBe(en['eventMenu.deleted'])

    act(() => root?.unmount())
    container?.remove()
    render()

    expect(card().textContent).toBe(en['eventMenu.deleted'])
  })

  it('holds the focus the dialog had nowhere to return', () => {
    render()
    deleteIt()

    expect(document.activeElement).toBe(card())
    expect(card().getAttribute('tabindex')).toBe('-1')
  })

  it('leaves focus alone when something else holds it', () => {
    render()
    const elsewhere = document.createElement('input')
    document.body.append(elsewhere)
    const trigger = card().querySelector<HTMLButtonElement>(
      '[aria-haspopup="menu"]',
    )
    if (!trigger) throw new Error('the card drew no menu')
    pointer(trigger, 'pointerdown')
    const row = document.querySelector<HTMLElement>('[role="menuitem"]')
    if (!row) throw new Error('the menu drew no row')
    act(() => row.click())

    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
    })
    act(() => void document.dispatchEvent(escape))
    elsewhere.focus()
    act(() => markEventDeleted(EVENT.did, EVENT.rkey))

    expect(card().textContent).toBe(en['eventMenu.deleted'])
    expect(document.activeElement).toBe(elsewhere)
    elsewhere.remove()
  })

  it('does not take focus when it is drawn for an older delete', () => {
    render()
    deleteIt()
    act(() => root?.unmount())
    container?.remove()

    render()

    expect(card().textContent).toBe(en['eventMenu.deleted'])
    expect(document.activeElement).toBe(document.body)
  })
})
