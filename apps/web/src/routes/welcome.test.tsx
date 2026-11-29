import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { OnboardingPayload } from '#/lib/onboarding/api'
import type { ComponentProps, ComponentType, ReactNode } from 'react'

// The route renders through router and query providers that throw outside
// their apps — the same stand-ins the site-header suite uses. The payload
// enters through the mocked useQuery, which is the only read the component
// performs.
vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (opts: unknown) => opts,
  rootRouteId: '__root__',
  Link: ({
    to,
    search: _search,
    params: _params,
    ...rest
  }: {
    to?: string
    search?: unknown
    params?: unknown
  } & ComponentProps<'a'>): ReactNode => <a href={to} {...rest} />,
  useLoaderData: () => loaderData,
  useNavigate: () => () => Promise.resolve(),
  useRouter: () => ({ invalidate: () => Promise.resolve() }),
}))
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: PAYLOAD, isPending: false }),
  useQueryClient: () => ({}),
}))
vi.mock('#/lib/onboarding/queries', () => ({ discoveryQuery: () => ({}) }))
vi.mock('#/lib/onboarding/api', () => ({
  submitDiscoveryPrefs: vi.fn(),
  submitFollowPack: vi.fn(),
}))
vi.mock('#/lib/curation/queries', () => ({
  invalidateCuratedFeeds: vi.fn(),
  patchFollowedVenues: vi.fn(),
}))
vi.mock('#/lib/analytics/client', () => ({ track: vi.fn() }))
vi.mock('#/lib/use-locate-me', () => ({
  useLocateMe: () => ({
    locateMe: vi.fn(),
    locating: false,
    geoError: null,
    cancelLocate: vi.fn(),
  }),
}))

// The root match's session, which is what says whether anyone is signed in.
// Mutable so a case can be a signed-in viewer without a second module graph.
let loaderData: { did: string } | null = null

const PAYLOAD: OnboardingPayload = {
  signedIn: false,
  degraded: false,
  packs: [
    {
      slug: 'club-nights',
      titleKey: 'pack.music.title',
      descriptionKey: 'pack.music.description',
      venues: [
        { did: 'did:plc:v1', label: 'Kantine', eventCount: 2, claimed: false },
      ],
    },
  ],
  // Even when the index offers tags, no interests step may render (VEN-1068).
  interestOptions: [{ value: 'techno', count: 5 }],
  cityOptions: [{ value: 'Berlin', count: 3, lat: 52.52, lng: 13.405 }],
  followedDids: [],
  prefs: null,
}

const { Route } = await import('./welcome')
const Welcome = (Route as unknown as { component: ComponentType }).component

describe('welcome', () => {
  const html = renderToStaticMarkup(<Welcome />)

  it('no longer asks what the viewer is into (VEN-1068)', () => {
    expect(html).not.toContain('What are you into?')
    expect(html).not.toContain('techno')
  })

  it('renumbers the remaining steps without a gap', () => {
    expect(html).toMatch(/1\.<\/span><h2[^>]*>Where are you\?/)
    expect(html).toMatch(/2\.<\/span><h2[^>]*>Starter packs/)
    expect(html).not.toMatch(/3\.<\/span><h2/)
  })

  it('still offers the sign-in path to the login screen', () => {
    expect(html).toContain('href="/login"')
    expect(html).toContain('Sign in')
  })
})

// The payload is two HTTP reads joined, and its viewer half degrades to
// not-signed-in rather than failing — so a signed-in viewer whose half did not
// arrive used to get this screen's signed-out shape: the sign-in prompt,
// unfollowable packs, and picks saved to the browser rather than the account.
// The session the document was rendered for is the answer.
describe('welcome for a viewer whose own half of the payload failed', () => {
  it('takes the session over the payload', () => {
    loaderData = { did: 'did:plc:me' }
    try {
      const html = renderToStaticMarkup(<Welcome />)

      expect(PAYLOAD.signedIn).toBe(false)
      expect(html).not.toContain('href="/login"')
      // The pack's Follow button, which a signed-out viewer cannot press.
      expect(html).not.toMatch(/<button[^>]*disabled[^>]*>\s*Follow/)
    } finally {
      loaderData = null
    }
  })
})
