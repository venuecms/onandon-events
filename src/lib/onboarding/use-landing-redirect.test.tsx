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
import type { ReactElement } from 'react'
import type { Root } from 'react-dom/client'

// A stand-in for the router: outside a RouterProvider useNavigate throws on
// its first hook, and the navigation itself is the whole observable effect of
// this hook.
const navigate = vi.fn()
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
}))

const { useLandingRedirect } = await import('./use-landing-redirect')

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

function render(element: ReactElement): void {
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
  // left a signed-out viewer who had finished onboarding on the one page that
  // has nothing for them: no feed without an account, and no offer of setup
  // they have not already answered.
  it('sends a signed-out device that has been through onboarding to the listing', () => {
    markOnboarded()
    render(<Gate signedIn={false} />)
    expect(sentTo('/events')).toBe(true)
    expect(navigate).toHaveBeenCalledTimes(1)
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
