// @vitest-environment jsdom
//
// What the author sees once the delete lands: the card's own slot, holding the
// confirmation. A live DOM and not a static render, because the two things
// this is about — that the menu's own card is what gets replaced, and where
// focus goes when it is — only exist across that commit.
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

// A Link outside a RouterProvider throws on its first hook.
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

// The confirmed delete, without the server function: what the write does to
// the PDS is use-delete-event's suite. The mark it leaves is the real one, and
// is what the card reads.
vi.mock('#/lib/events/use-delete-event', async () => {
  // Aliased: this factory is hoisted above the imports, so it cannot reach the
  // binding at the top of the file and must not shadow it either.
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
  // The mark lives for the life of the module, which is this whole file in a
  // run and the whole document in a browser.
  forgetDeletedEvents()
})

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = null
  container = null
})

// See radius-select.test.tsx: jsdom ships no PointerEvent, and Radix opens the
// menu on `pointerdown`.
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

// The whole way through: the card's menu, its one row, and the question that
// row asks. Each step is read out of the document *before* its act, since
// rendering inside one nests a second act and React stops committing.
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

    // The same box: a hole where a card was reads as a layout bug, and the
    // grid row takes its height from its tallest item.
    const deleted = card()
    expect(deleted.textContent).toBe(en['eventMenu.deleted'])
    expect(deleted.textContent).not.toContain('Drone night')
    // Nothing left to press — including the menu, which went with the card it
    // was on.
    expect(deleted.querySelector('[aria-haspopup="menu"]')).toBeNull()
    expect(document.querySelectorAll('[data-slot="event-card"]')).toHaveLength(
      1,
    )
  })

  // The bug this is not allowed to have: held as the card's own state, the
  // deletion was lost the moment anything remounted the grid — and the Images
  // switch redraws every event surface with no navigation and no refetch, so
  // the deleted card came back with a working menu on it.
  it('stays deleted when the surface redraws it', () => {
    render()
    deleteIt()
    expect(card().textContent).toBe(en['eventMenu.deleted'])

    // A remount, which is all the Images switch is to a card: the component
    // is built again from the same props, with none of its state.
    act(() => root?.unmount())
    container?.remove()
    render()

    expect(card().textContent).toBe(en['eventMenu.deleted'])
  })

  it('holds the focus the dialog had nowhere to return', () => {
    render()
    deleteIt()

    // Radix returns focus to what was focused before the dialog opened, which
    // this card replaced — without this, focus is on <body> and the next Tab
    // restarts at the top of the page. It is also what reads the confirmation
    // out.
    expect(document.activeElement).toBe(card())
    // And it is not a tab stop for everyone who comes after.
    expect(card().getAttribute('tabindex')).toBe('-1')
  })

  // The dialog can be left while the write runs, so the confirmation can land
  // when the viewer is already somewhere else on the page — and that is where
  // their focus belongs.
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

    // Out of the dialog and on with the page, then the write lands.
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

  // The placeholder a surface draws for an event deleted earlier in the
  // session is just a box. Taking focus on that mount would scroll the page to
  // it — on every arrival at a feed the server still answers with the event,
  // which it does for the two minutes its caches hold.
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
