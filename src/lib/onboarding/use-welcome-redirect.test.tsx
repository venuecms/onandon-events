// @vitest-environment jsdom
//
// needsWelcome is covered as a pure function in first-run.test.ts; what this
// suite is for is the wiring around it, which is where the gate can go wrong
// in ways types cannot see: a decision taken before the device can be read,
// one taken twice, or one taken for a payload that said not to.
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

const { useWelcomeRedirect } = await import('./use-welcome-redirect')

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

type Props = Parameters<typeof useWelcomeRedirect>[0]

function Gate(props: Props) {
  useWelcomeRedirect(props)
  return null
}

function sentToWelcome(): boolean {
  return navigate.mock.calls.some(
    ([arg]) => arg?.to === '/welcome' && arg?.replace === true,
  )
}

describe('useWelcomeRedirect', () => {
  it('sends a signed-out visitor with an empty device to the setup screen', () => {
    render(<Gate signedIn={false} />)
    expect(sentToWelcome()).toBe(true)
    // Replacing rather than pushing, so Back goes where the viewer came from
    // instead of onto the page that bounced them.
    expect(navigate).toHaveBeenCalledTimes(1)
  })

  it('leaves a device that already holds a region alone', () => {
    saveRegion(BERLIN)
    render(<Gate signedIn={false} />)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('leaves a device that has been through onboarding alone', () => {
    markOnboarded()
    render(<Gate signedIn={false} />)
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
    expect(sentToWelcome()).toBe(true)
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
