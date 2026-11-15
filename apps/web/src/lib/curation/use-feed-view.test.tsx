// @vitest-environment jsdom
//
// The live half of the preference: the switch sits in the account menu and the
// feeds it governs are elsewhere on the page, so what redraws them is the
// subscription, and what makes the next visit open the same way is a cookie
// this suite needs a document to have.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ImagesMenuItem } from '#/components/images-menu-item'
import { FeedBody } from '#/components/feed-body'
import { readCookieValue } from '#/lib/events/location-selection'
import { whenSections } from '#/lib/display'
import { AGENDA_COLUMNS, LANDING_FEED_GRID } from '#/lib/layout'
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
//
// The name is written out rather than read from the const above: ImagesMenuItem
// pulls feed-view.ts in through a static import, so this factory runs before
// the module body that declares it.
vi.mock('./stored-feed-view', () => ({
  FEED_VIEW_COOKIE: 'venue-feed-view',
  readFeedViewCookie: () => readCookieValue(document.cookie, 'venue-feed-view'),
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

// The switch and a feed as two separate subscribers, which is the arrangement
// the store exists for: the control lives in the header and every card surface
// on the page has to redraw from a press on it.
function Feed() {
  const { view } = useFeedView()
  return (
    <FeedBody
      view={view}
      sections={SECTIONS}
      timeZone="UTC"
      now={NOW}
      gridClassName={LANDING_FEED_GRID}
      // A plain row in place of EventCard, which carries pressable controls of
      // its own that the queries below would pick up.
      renderItem={(card) => <div>{card.name}</div>}
    />
  )
}

function Harness() {
  return (
    <>
      <ImagesMenuItem />
      <Feed />
    </>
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

function images(): HTMLButtonElement {
  const found = host?.querySelector('button[role="switch"]')
  expect(found, en['images.label']).toBeTruthy()
  return found as HTMLButtonElement
}

function on(): boolean {
  return images().getAttribute('aria-checked') === 'true'
}

describe('the Images setting', () => {
  it('is on to begin with', () => {
    mount()
    expect(on()).toBe(true)
    expect(host?.innerHTML).toContain(LANDING_FEED_GRID)
  })

  it('redraws every feed on the page as a list when it goes off', () => {
    mount()
    act(() => images().click())
    expect(on()).toBe(false)
    // The feed is a separate subscriber to the same store, so this is the
    // press reaching a component the switch does not render.
    expect(host?.innerHTML).toContain(AGENDA_COLUMNS)
    expect(host?.innerHTML).not.toContain(LANDING_FEED_GRID)
  })

  it('holds across a remount', () => {
    // Out of the store, not component state: a later mount has to agree with
    // the press that came before it.
    mount()
    act(() => images().click())
    unmount()
    mount()
    expect(on()).toBe(false)
    expect(host?.innerHTML).toContain(AGENDA_COLUMNS)
  })

  it('goes back on', () => {
    mount()
    act(() => images().click())
    act(() => images().click())
    expect(on()).toBe(true)
    expect(host?.innerHTML).toContain(LANDING_FEED_GRID)
  })

  it('keeps focus on the switch, which no press unmounts', () => {
    // The control sits outside the feeds it redraws, so unlike the heading
    // switch it replaced it survives its own press — and a keyboard viewer can
    // toggle it twice without tabbing back.
    mount()
    const control = images()
    control.focus()
    act(() => control.click())
    expect(document.activeElement).toBe(images())
  })

  it('writes a cookie the next document can read', () => {
    // The whole reason this is not localStorage: the server renders the feed,
    // and this is what it reads to render the right shape.
    mount()
    act(() => images().click())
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
      act(() => images().click())
      expect(on()).toBe(false)
    } finally {
      delete (document as Partial<Document>).cookie
      if (descriptor) {
        Object.defineProperty(Document.prototype, 'cookie', descriptor)
      }
    }
  })
})
