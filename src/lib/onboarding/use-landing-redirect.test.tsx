// @vitest-environment jsdom
//
// landingRedirect is covered as a pure function in first-run.test.ts; what
// this suite is for is the wiring around it, which is where the gate can go
// wrong in ways types cannot see: a decision taken before the device can be
// read, one taken twice, or one taken for a payload that said not to.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { markOnboarded, saveRegion } from './first-run'
import type { ReactElement, ReactNode } from 'react'
import type { Root } from 'react-dom/client'

// A stand-in for the router: outside a RouterProvider useNavigate throws on
// its first hook, and the navigation itself is the whole observable effect of
// this hook. `Link` comes with it for the one case that renders the real
// welcome nudge — an anchor rather than null, because the Button it sits in
// clones its child through a Slot.
const navigate = vi.fn()
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  Link: ({ children }: { children?: ReactNode }) => <a href="#">{children}</a>,
}))

const { useLandingRedirect } = await import('./use-landing-redirect')
const { WelcomeNudge } = await import('#/components/onboarding')

const BERLIN = { lat: 52.52, lng: 13.405 }

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

// jsdom under an opaque origin hands out a `localStorage` with none of the
// Storage methods on it, which client-prefs reads as "nowhere to persist" —
// every case below would then run against an empty device. An in-memory one
// in its place is what makes "this device already holds a region" testable at
// all, and it goes through the same property the app reads.
const store = new Map<string, string>()
beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
  })
})

let root: Root | null = null
let host: HTMLElement | null = null

beforeEach(() => {
  navigate.mockClear()
  store.clear()
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

// Replaces whatever is mounted, so a case that renders twice — the nudge,
// then the gate that reads what dismissing it wrote — leaves nothing behind
// for the next render to re-run effects from.
function render(element: ReactElement): void {
  act(() => root?.unmount())
  host?.remove()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root?.render(element))
}

type Props = Parameters<typeof useLandingRedirect>[0]

function Gate(props: Props) {
  useLandingRedirect(props)
  return null
}

// Replacing rather than pushing is part of every claim below, not a detail of
// one: every URL that reaches this hook is one the landing page will not
// display, so a history entry for it is a Back that bounces straight forward
// again.
function sentTo(path: string): boolean {
  return navigate.mock.calls.some(
    ([arg]) => arg?.to === path && arg?.replace === true,
  )
}

describe('useLandingRedirect', () => {
  it('sends a signed-out visitor with an empty device to the setup screen', () => {
    render(<Gate signedIn={false} />)
    expect(sentTo('/welcome')).toBe(true)
    expect(navigate).toHaveBeenCalledTimes(1)
  })

  it('leaves a device that already holds a region alone', () => {
    saveRegion(BERLIN)
    render(<Gate signedIn={false} />)
    expect(navigate).not.toHaveBeenCalled()
  })

  // VEN-1087. The old behaviour was to leave this device alone too, which
  // left a signed-out viewer who had finished onboarding on a page that
  // cannot be about them — a feed needs an account to compose one from, and
  // the setup offer above it is one they have already answered.
  it('sends a signed-out device that has been through onboarding to the listing', () => {
    markOnboarded()
    render(<Gate signedIn={false} />)
    expect(sentTo('/events')).toBe(true)
    expect(navigate).toHaveBeenCalledTimes(1)
  })

  // The flag is set by three paths, and this is the one that does not look
  // like onboarding: WelcomeNudge's ✕ writes it, because a dismissal has been
  // an answer rather than a snooze since VEN-1064. So closing the card is also
  // the viewer's last visit to the hero on this device.
  //
  // Driven through the real card rather than asserted off markOnboarded,
  // because the claim is about the two features being a flag apart: a
  // dismissal that stopped writing it, or started writing its own, would
  // leave this suite passing against a markOnboarded() nobody calls.
  it('counts a nudge the viewer dismissed as having been through it', () => {
    render(<WelcomeNudge />)
    const dismiss = host?.querySelector('[aria-label="Dismiss welcome"]')
    expect(
      dismiss,
      'the nudge renders for a device that has not onboarded',
    ).not.toBeNull()
    act(() => void (dismiss as HTMLButtonElement).click())

    render(<Gate signedIn={false} />)
    expect(sentTo('/events')).toBe(true)
  })

  it('leaves an onboarded viewer who is signed in on their feed', () => {
    markOnboarded()
    render(<Gate signedIn={true} followedDids={['did:plc:venue']} />)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('takes no decision during render, where the server shares the pass', () => {
    // The gate reads localStorage, which the server has none of, so it has to
    // live in an effect: decided during render it would answer differently in
    // the two passes, and on the server it would answer "needed" for every
    // visitor. react-dom/server runs the render and not the effects, so a
    // clean pass here is the whole claim.
    expect(renderToStaticMarkup(<Gate signedIn={false} />)).toBe('')
    expect(navigate).not.toHaveBeenCalled()
  })

  it('decides once, however often the payload behind it re-renders', () => {
    render(<Gate signedIn={true} followedDids={[]} prefs={null} />)
    act(() =>
      root?.render(
        <Gate
          signedIn={true}
          followedDids={[]}
          prefs={{ region: null, interests: [] }}
        />,
      ),
    )
    act(() =>
      root?.render(<Gate signedIn={true} followedDids={[]} prefs={null} />),
    )
    expect(navigate).toHaveBeenCalledTimes(1)
  })

  it('asks nothing while disabled, and asks once it is enabled', () => {
    render(
      <Gate signedIn={true} followedDids={[]} prefs={null} enabled={false} />,
    )
    expect(navigate).not.toHaveBeenCalled()
    act(() =>
      root?.render(
        <Gate signedIn={true} followedDids={[]} prefs={null} enabled={true} />,
      ),
    )
    expect(sentTo('/welcome')).toBe(true)
  })

  it('counts the account’s picks and follows, not just the device’s', () => {
    render(
      <Gate
        signedIn={true}
        followedDids={['did:plc:venue']}
        prefs={{ region: BERLIN, interests: [] }}
      />,
    )
    expect(navigate).not.toHaveBeenCalled()
  })
})
