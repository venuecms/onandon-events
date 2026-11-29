import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_CURATION, NO_RSVP, UNRESOLVED_RSVP } from '#/lib/viewer/state'
import type { ViewerEventState } from '#/lib/viewer/types'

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
vi.mock('#/lib/viewer/queries', () => ({
  viewerEventStateQuery: () => ({ queryKey: ['viewer-event-state'] }),
  patchViewerEventState: vi.fn(),
}))
vi.mock('#/lib/rsvp/api', () => ({ submitRsvp: vi.fn() }))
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
  beforeEach(() => {
    viewer.data = undefined
    viewer.isError = false
    viewer.isFetching = false
  })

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

  it('is disabled with an explanation when the read landed degraded', () => {
    viewer.data = signedIn(UNRESOLVED_RSVP)
    const html = render()
    expect(html).toContain(' disabled=""')
    expect(html).toContain('Could not load your RSVP.')
  })

  it('is quietly inert while the first read is in flight', () => {
    const html = render()
    expect(html).toContain(' disabled=""')
    expect(html).not.toContain('Could not load your RSVP.')
  })
})
