// @vitest-environment jsdom
//
// The live half of the preference: a press is not a navigation, so what makes
// the feed redraw is the subscription, and what makes the next visit open the
// same way is a cookie this suite needs a document to have.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { FeedViewSwitch } from '#/components/feed-view-switch'
import { FeedBody } from '#/components/feed-body'
import { readCookieValue } from '#/lib/events/location-selection'
import { whenSections } from '#/lib/display'
import { LANDING_FEED_GRID } from '#/lib/layout'
import { en } from '#/lib/i18n/messages/en'
import type { Root } from 'react-dom/client'
import type { ComponentProps, ReactNode } from 'react'
import type { CardEvent } from '#/lib/events/types'

const FEED_VIEW_COOKIE = 'venue-feed-view'

// readFeedViewCookie is a createIsomorphicFn, whose branch is chosen at build
// time by the Start vite plugin. Vitest does not run that plugin and its
// fallback resolves to the *server* branch, which would look for a request
// cookie that does not exist in a jsdom run and read every write below as
// "never picked". The client branch is what a browser runs and what these
// assertions are about, so it is wired up here by hand — the same stand-in
// use-stored-location.test.tsx makes for the location's reader.
vi.mock('./stored-feed-view', () => ({
  FEED_VIEW_COOKIE,
  readFeedViewCookie: () => readCookieValue(document.cookie, FEED_VIEW_COOKIE),
}))

// The agenda's rows are Links, and a Link outside a RouterProvider throws on
// its first hook.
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

const { DEFAULT_FEED_VIEW, readFeedView, saveFeedView, useFeedView } =
  await import('./feed-view')

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
})

let root: Root | null = null
let host: HTMLElement | null = null

afterEach(() => {
  unmount()
  // Through the public write, which clears both the cookie and the pick held
  // for the document — neither may reach the next test.
  saveFeedView(DEFAULT_FEED_VIEW)
})

const NOW = new Date('2026-10-03T12:00:00Z')
const SECTIONS = whenSections(
  [
    {
      uri: 'at://did:plc:venue/community.lexicon.calendar.event/1',
      did: 'did:plc:venue',
      rkey: '1',
      name: 'A show',
      createdAt: '2026-09-01T00:00:00.000Z',
      startsAt: '2026-10-03T20:00:00Z',
      locations: [{ name: 'Fylkingen' }],
      tags: [],
      source: 'atproto',
    } satisfies CardEvent,
  ],
  NOW,
  'UTC',
)

// The switch inside the feed it redraws, which is the whole of the focus
// problem below: the two shapes are different components, so a press unmounts
// the control that was pressed.
function Harness() {
  const { view, setView } = useFeedView()
  return (
    <FeedBody
      view={view}
      sections={SECTIONS}
      timeZone="UTC"
      now={NOW}
      gridClassName={LANDING_FEED_GRID}
      claimedNames={new Map()}
      aside={<FeedViewSwitch view={view} onChange={setView} />}
      // A plain row in place of EventCard, which carries pressable controls of
      // its own that the queries below would pick up.
      renderItem={(card) => <div>{card.name}</div>}
    />
  )
}

function mount() {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root?.render(<Harness />))
}

function unmount() {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
}

function button(label: string): HTMLButtonElement {
  const found = host?.querySelector(`button[aria-label="${label}"]`)
  expect(found, label).toBeTruthy()
  return found as HTMLButtonElement
}

function pressed(): string[] {
  return [...(host?.querySelectorAll('button[aria-pressed="true"]') ?? [])].map(
    (el) => el.getAttribute('aria-label') ?? '',
  )
}

describe('picking a feed shape', () => {
  it('redraws under the new shape', () => {
    mount()
    expect(pressed()).toEqual([en['home.viewGrid']])
    act(() => button(en['home.viewList']).click())
    expect(pressed()).toEqual([en['home.viewList']])
    // Out of the store, not component state: the feed's two halves subscribe
    // separately, and a later mount has to agree with the one that was pressed.
    unmount()
    mount()
    expect(pressed()).toEqual([en['home.viewList']])
  })

  it('goes back', () => {
    mount()
    act(() => button(en['home.viewList']).click())
    act(() => button(en['home.viewGrid']).click())
    expect(pressed()).toEqual([en['home.viewGrid']])
    // The grid really did come back, not just the pressed state.
    expect(host?.innerHTML).toContain(LANDING_FEED_GRID)
  })

  it('keeps focus on the switch it redrew the page from', () => {
    // The two shapes are different components, so the press unmounts the button
    // that was clicked and focus falls to <body> — from where a keyboard viewer
    // would have to tab the whole document to reach the switch again.
    mount()
    const list = button(en['home.viewList'])
    list.focus()
    act(() => list.click())
    expect(document.activeElement).toBe(button(en['home.viewList']))
    // And back, where the grid's own subtree is the one being rebuilt.
    const grid = button(en['home.viewGrid'])
    act(() => grid.click())
    expect(document.activeElement).toBe(button(en['home.viewGrid']))
  })

  it('does not steal focus from the page on a plain render', () => {
    // The restore is a press's business only: a feed that re-rendered for any
    // other reason must not pull focus out of whatever the viewer was using.
    mount()
    const elsewhere = document.createElement('input')
    document.body.append(elsewhere)
    elsewhere.focus()
    act(() => root?.render(<Harness />))
    expect(document.activeElement).toBe(elsewhere)
    elsewhere.remove()
  })

  it('writes a cookie the next document can read', () => {
    // The whole reason this is not localStorage: the server renders the feed,
    // and this is what it reads to render the right shape.
    mount()
    act(() => button(en['home.viewList']).click())
    expect(document.cookie).toContain(`${FEED_VIEW_COOKIE}=list`)
    expect(readFeedView()).toBe('list')
  })

  it('still switches where the cookie cannot be written', () => {
    // A sandboxed frame throws at the property itself; a browser set to block
    // site data takes the assignment and stores nothing. The pick has to hold
    // for the document anyway, or the switch does nothing observable at all.
    const descriptor = Object.getOwnPropertyDescriptor(
      Document.prototype,
      'cookie',
    )
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: () => '',
      set: () => {
        throw new Error('denied')
      },
    })
    try {
      mount()
      act(() => button(en['home.viewList']).click())
      expect(pressed()).toEqual([en['home.viewList']])
    } finally {
      delete (document as Partial<Document>).cookie
      if (descriptor) {
        Object.defineProperty(Document.prototype, 'cookie', descriptor)
      }
    }
  })
})
