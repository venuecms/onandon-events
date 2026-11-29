import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { OnboardingPayload } from '#/lib/onboarding/api'
import type { ComponentProps, ComponentType, ReactNode } from 'react'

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

describe('welcome for a viewer whose own half of the payload failed', () => {
  it('takes the session over the payload', () => {
    loaderData = { did: 'did:plc:me' }
    try {
      const html = renderToStaticMarkup(<Welcome />)

      expect(PAYLOAD.signedIn).toBe(false)
      expect(html).not.toContain('href="/login"')
      expect(html).not.toMatch(/<button[^>]*disabled[^>]*>\s*Follow/)
    } finally {
      loaderData = null
    }
  })
})
