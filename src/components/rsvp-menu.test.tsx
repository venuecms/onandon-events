import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_CURATION, NO_RSVP, UNRESOLVED_RSVP } from '#/lib/viewer/state'
import type { ViewerEventState } from '#/lib/viewer/types'

// What the shared viewer-state query answers with, swapped per test. The
// component reads it through useQuery, so mocking the hook is the whole
// harness — no QueryClientProvider, no fetch.
const viewer = vi.hoisted(() => ({
  data: undefined as ViewerEventState | undefined,
  isError: false,
  isFetching: false,
}))

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({
    data: viewer.data,
    isError: viewer.isError,
    isFetching: viewer.isFetching,
  }),
  useQueryClient: () => ({}),
}))
// The query module reaches server functions at import time; none of that
// belongs in a static render.
vi.mock('#/lib/viewer/queries', () => ({
  viewerEventStateQuery: () => ({ queryKey: ['viewer-event-state'] }),
  patchViewerEventState: vi.fn(),
}))
vi.mock('#/lib/rsvp/functions', () => ({ submitRsvp: vi.fn() }))
vi.mock('#/lib/analytics/client', () => ({ track: vi.fn() }))

const { RsvpMenu } = await import('./rsvp-menu')

const REF = { did: 'did:plc:venue', rkey: 'show' }

function render(viewerDid: string | null = 'did:plc:viewer'): string {
  return renderToStaticMarkup(<RsvpMenu {...REF} viewerDid={viewerDid} />)
}

function signedIn(rsvp: ViewerEventState['rsvp']): ViewerEventState {
  return { signedIn: true, rsvp, curation: NO_CURATION }
}

describe('RsvpMenu', () => {
  // The stub is one mutable object, so every flag goes back to its default
  // before each test — a test sets only what it is about, and nothing
  // leaks forward into the suite.
  beforeEach(() => {
    viewer.data = undefined
    viewer.isError = false
    viewer.isFetching = false
  })

  // VEN-1044: the frame draws one dropdown pill that carries the viewer's
  // status, not a row of one button per status. Closed, the menu's options
  // are not in the document at all — asserting their absence is the
  // regression test against the old three-button row.
  it('renders one closed dropdown pill, not a button per status', () => {
    viewer.data = signedIn({
      status: 'interested',
      rkey: 'r1',
      degraded: false,
    })
    const html = render()
    expect(html).toContain('Interested')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('rounded-full')
    expect(html).not.toContain('Going')
    expect(html).not.toContain('Can&#x27;t go')
  })

  // VEN-1046: 2rem, not the 2.25rem the `pill` size shipped with — the
  // rounded controls read a touch tall against the type beside them. The
  // whole row takes its height from this one size token, so asserting it
  // here covers the follow and save pills that sit next to this trigger.
  it('stands the dropdown pill 2rem tall', () => {
    viewer.data = signedIn(NO_RSVP)
    const html = render()
    expect(html).toContain('h-8')
    expect(html).not.toContain('h-9')
  })

  it('labels the pill RSVP while the viewer has none', () => {
    viewer.data = signedIn(NO_RSVP)
    const html = render()
    expect(html).toContain('RSVP')
    expect(html).not.toContain('Interested')
    expect(html).not.toContain(' disabled=""')
  })

  // A record written by another app can carry a status token we don't
  // recognize — there is an RSVP to clear, but no label to show for it.
  it('falls back to the RSVP label for an unrecognized status', () => {
    viewer.data = signedIn({ status: null, rkey: 'r1', degraded: false })
    expect(render()).toContain('RSVP')
  })

  it('is disabled with a sign-in hint for a signed-out viewer', () => {
    viewer.data = undefined
    const html = render(null)
    expect(html).toContain(' disabled=""')
    expect(html).toContain('Sign in to RSVP')
  })

  // A degraded read landed: acting on it could replace an RSVP the scan
  // never saw, so the pill stays inert and says why.
  it('is disabled with an explanation when the read landed degraded', () => {
    viewer.data = signedIn(UNRESOLVED_RSVP)
    const html = render()
    expect(html).toContain(' disabled=""')
    expect(html).toContain('Could not load your RSVP.')
  })

  // The first read still in flight is just briefly inert — no error line.
  it('is quietly inert while the first read is in flight', () => {
    const html = render()
    expect(html).toContain(' disabled=""')
    expect(html).not.toContain('Could not load your RSVP.')
  })
})
