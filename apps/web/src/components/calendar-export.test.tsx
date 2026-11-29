// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CalendarExport } from './calendar-export'
import { publicApiBaseUrl } from '#/lib/api/base-url'
import type { Root } from 'react-dom/client'

// The URLs a viewer hands to a calendar app or a feed reader. They are kept
// where they are pasted, so which origin they name is the whole of what
// matters here — and both documents are the API's now.

vi.mock('#/lib/api/base-url', () => ({ publicApiBaseUrl: vi.fn() }))
vi.mock('#/lib/i18n/context', () => ({
  useTranslate: () => (key: string) => key,
}))

const DID = 'did:plc:alice'

let container: HTMLElement
let root: Root

beforeEach(() => {
  ;(
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.resetAllMocks()
})

function hrefs(): Array<string> {
  act(() => root.render(<CalendarExport did={DID} rss />))
  return [...container.querySelectorAll('a')].map(
    (a) => a.getAttribute('href') ?? '',
  )
}

describe('CalendarExport', () => {
  it('addresses the API origin when the browser has one', () => {
    vi.mocked(publicApiBaseUrl).mockReturnValue('https://api-events.onandon.cc')

    const [ical, google, rss] = hrefs()

    expect(ical).toBe(
      `webcal://api-events.onandon.cc/api/calendar.ics?did=${encodeURIComponent(DID)}`,
    )
    expect(google).toContain(
      encodeURIComponent('webcal://api-events.onandon.cc/api/calendar.ics'),
    )
    expect(rss).toBe(
      `https://api-events.onandon.cc/api/feed.xml?did=${encodeURIComponent(DID)}`,
    )
  })

  // The proxied deployment: the API answers under this hostname, so the URL is
  // this origin — which is also every subscription handed out before the move.
  it('falls back to the origin the viewer is on', () => {
    vi.mocked(publicApiBaseUrl).mockReturnValue('')

    const [ical, , rss] = hrefs()

    expect(ical).toBe(
      `webcal://${window.location.host}/api/calendar.ics?did=${encodeURIComponent(DID)}`,
    )
    expect(rss).toBe(
      `${window.location.origin}/api/feed.xml?did=${encodeURIComponent(DID)}`,
    )
  })
})
