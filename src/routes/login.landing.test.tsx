// @vitest-environment jsdom
//
// VEN-1101: where a sign-in lands. signInLanding is a pure function with its
// own suite; what this one covers is the only place it is asked — the submit
// handler — because the answer travels as the OAuth `state` parameter and the
// bug it fixes was entirely about the value handed over here. A suite that
// asserted the rule and not the call would have passed against the header's
// old returnTo all along.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import {
  markOnboarded,
  saveInterests,
  saveRegion,
} from '#/lib/onboarding/first-run'
import type { ComponentType, ReactElement } from 'react'
import type { Root } from 'react-dom/client'

const HANDLE = 'alice.bsky.social'
const BERLIN = { lat: 52.52, lng: 13.405 }

const mocks = vi.hoisted(() => ({
  // Mutable, so a case can be the viewer who arrived through a link that does
  // mean a specific page. Widened at the field rather than over the object,
  // which reads as a no-op assertion to eslint.
  search: { returnTo: undefined as string | undefined },
  // Answers "not ok" on purpose: the success path assigns
  // `window.location.href`, which jsdom cannot follow. The whole observable
  // effect under test is the argument, and a rejected start still records it.
  startAtprotoLogin: vi.fn<
    (input: { data: { handle: string; returnTo?: string } }) => Promise<{
      ok: false
      error: string
    }>
  >(() => Promise.resolve({ ok: false, error: 'oauth' })),
}))

// Router and query stand-ins, as in login.test.tsx — the form's resting state
// is "no suggestions", which is all this suite needs the typeahead to be.
vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({
    ...opts,
    useSearch: () => mocks.search,
  }),
  redirect: (options: unknown) => options,
}))
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: [] }),
  queryOptions: (options: unknown) => options,
  keepPreviousData: undefined,
}))
vi.mock('#/lib/auth/functions', () => ({
  hasActiveSession: vi.fn(),
  startAtprotoLogin: mocks.startAtprotoLogin,
}))
vi.mock('#/lib/analytics/client', () => ({ track: vi.fn() }))

const { Route } = await import('./login')
const Login = (Route as unknown as { component: ComponentType }).component

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

// jsdom under an opaque origin hands out a `localStorage` with none of the
// Storage methods on it, which client-prefs reads as "nowhere to persist" —
// every case below would then run against an empty device. Same in-memory
// stand-in use-landing-redirect.test.tsx installs, through the same property
// the app reads.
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
  mocks.startAtprotoLogin.mockClear()
  mocks.search = { returnTo: undefined }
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

// Through the native value setter and an input event, the only way a
// controlled input's state moves: assigning `.value` alone leaves React's
// `handle` empty, and the handler reads that and not the DOM.
function type(value: string): void {
  const input = host?.querySelector('input')
  expect(input, 'the handle field renders').not.toBeNull()
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set
  act(() => {
    setter?.call(input, value)
    input?.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function submit(): Promise<void> {
  const form = host?.querySelector('form')
  expect(form, 'the sign-in form renders').not.toBeNull()
  await act(async () => {
    form?.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    )
  })
}

async function signIn(): Promise<{ handle: string; returnTo?: string }> {
  render(<Login />)
  type(HANDLE)
  await submit()
  expect(mocks.startAtprotoLogin).toHaveBeenCalledTimes(1)
  return mocks.startAtprotoLogin.mock.calls[0][0].data
}

describe('where a sign-in is told to land', () => {
  it('lands on For You by default', async () => {
    markOnboarded()
    expect(await signIn()).toEqual({ handle: HANDLE, returnTo: '/' })
  })

  it('never lands on the search page, whatever page the sign-in came from', async () => {
    // The bug: the header's Sign in carried the current location, and an
    // onboarded signed-out visitor is sent to /events by the landing gate — so
    // the most ordinary sign-in there is came back to the search page. Nothing
    // about the page is readable from here any more, which is the fix.
    markOnboarded()
    saveRegion(BERLIN)
    const { returnTo } = await signIn()
    expect(returnTo).not.toBe('/events')
    // Asserted as well as negated: "not /events" is also true of the undefined
    // this used to hand over, which the callback then read as `/`. The claim is
    // that the destination is chosen here.
    expect(returnTo).toBe('/')
  })

  it('sets up a device that has never been through onboarding first', async () => {
    expect((await signIn()).returnTo).toBe('/welcome')
  })

  it('counts picks made while signed out as setup enough', async () => {
    // Left /welcome through a venue link rather than "Show me events", so the
    // flag is unset but the device holds answers. The landing gate reads this
    // viewer as settled too.
    saveInterests(['jazz'])
    expect((await signIn()).returnTo).toBe('/')
  })

  it('still honours a link that means a specific page', async () => {
    // /welcome mid-flow and /saved say where they want to come back to, and
    // those are the only two left that do.
    mocks.search = { returnTo: '/saved' }
    expect((await signIn()).returnTo).toBe('/saved')
  })
})
