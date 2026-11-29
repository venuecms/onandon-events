// @vitest-environment jsdom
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

// Vitest doesn't run the Start plugin, so createIsomorphicFn falls back to the
// server branch; the client branch is wired by hand. The factory is hoisted, hence the literal name.
vi.mock('./stored-feed-view', () => ({
  FEED_VIEW_COOKIE: 'venue-feed-view',
  readFeedViewCookie: () => readCookieValue(document.cookie, 'venue-feed-view'),
}))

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

function Feed() {
  const { view } = useFeedView()
  return (
    <FeedBody
      view={view}
      sections={SECTIONS}
      timeZone="UTC"
      now={NOW}
      gridClassName={LANDING_FEED_GRID}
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
    expect(host?.innerHTML).toContain(AGENDA_COLUMNS)
    expect(host?.innerHTML).not.toContain(LANDING_FEED_GRID)
  })

  it('holds across a remount', () => {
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
    mount()
    const control = images()
    control.focus()
    act(() => control.click())
    expect(document.activeElement).toBe(images())
  })

  it('writes a cookie the next document can read', () => {
    mount()
    act(() => images().click())
    expect(document.cookie).toContain(`${FEED_VIEW_COOKIE}=list`)
    expect(readFeedView()).toBe('list')
  })

  it('still switches where the cookie cannot be written', () => {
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
