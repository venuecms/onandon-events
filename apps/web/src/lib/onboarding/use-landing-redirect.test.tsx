// @vitest-environment jsdom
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

// A fresh wrapper per call so the effect really re-runs; on a stable `navigate`
// React skips it and "decides once" would pass with no latch.
const navigate = vi.fn()
vi.mock('@tanstack/react-router', () => ({
  useNavigate:
    () =>
    (...args: unknown[]) =>
      navigate(...args),
  Link: ({ children }: { children?: ReactNode }) => <a href="#">{children}</a>,
}))

const { useLandingRedirect } = await import('./use-landing-redirect')
const { WelcomeNudge } = await import('#/components/onboarding')

const BERLIN = { lat: 52.52, lng: 13.405 }

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

// jsdom's opaque-origin localStorage has no Storage methods, which client-prefs
// reads as "nowhere to persist".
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
  act(() => root?.unmount())
  host?.remove()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root?.render(element))
}

function Gate() {
  useLandingRedirect()
  return null
}

function sentTo(path: string): boolean {
  return navigate.mock.calls.some(
    ([arg]) => arg?.to === path && arg?.replace === true,
  )
}

describe('useLandingRedirect', () => {
  it('sends a visitor with an empty device to the setup screen', () => {
    render(<Gate />)
    expect(sentTo('/welcome')).toBe(true)
    expect(navigate).toHaveBeenCalledTimes(1)
  })

  it('leaves a device that already holds a region alone', () => {
    saveRegion(BERLIN)
    render(<Gate />)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('sends a device that has been through onboarding to the listing', () => {
    markOnboarded()
    render(<Gate />)
    expect(sentTo('/events')).toBe(true)
    expect(navigate).toHaveBeenCalledTimes(1)
  })

  it('counts a nudge the viewer dismissed as having been through it', () => {
    render(<WelcomeNudge />)
    const dismiss = host?.querySelector('[aria-label="Dismiss welcome"]')
    expect(
      dismiss,
      'the nudge renders for a device that has not onboarded',
    ).not.toBeNull()
    act(() => void (dismiss as HTMLButtonElement).click())

    render(<Gate />)
    expect(sentTo('/events')).toBe(true)
  })

  it('takes no decision during render, where the server shares the pass', () => {
    // react-dom/server runs the render and not the effects, so a clean pass is the claim.
    expect(renderToStaticMarkup(<Gate />)).toBe('')
    expect(navigate).not.toHaveBeenCalled()
  })

  it('decides once, however often the effect behind it re-runs', () => {
    render(<Gate />)
    act(() => root?.render(<Gate />))
    act(() => root?.render(<Gate />))
    expect(navigate).toHaveBeenCalledTimes(1)
  })
})
