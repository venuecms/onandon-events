import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { OnboardingPayload } from '#/lib/onboarding/functions'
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
  useLoaderData: () => null,
  useNavigate: () => () => Promise.resolve(),
  useRouter: () => ({ invalidate: () => Promise.resolve() }),
}))
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: PAYLOAD, isPending: false }),
  useQueryClient: () => ({}),
}))
vi.mock('#/lib/onboarding/queries', () => ({ discoveryQuery: () => ({}) }))
vi.mock('#/lib/onboarding/functions', () => ({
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

const PAYLOAD: OnboardingPayload = {
  signedIn: false,
  degraded: false,
  packs: [
    {
      slug: 'club-nights',
      title: 'Club nights',
      description: 'Dancefloors with public calendars.',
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
