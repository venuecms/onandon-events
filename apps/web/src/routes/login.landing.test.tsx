// @vitest-environment jsdom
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
  search: { returnTo: undefined as string | undefined },
  // Rejects on purpose: success assigns location.href, which jsdom can't follow.
  startAtprotoLogin: vi.fn<
    (input: { handle: string; returnTo?: string }) => Promise<{
      ok: false
      error: string
    }>
  >(() => Promise.resolve({ ok: false, error: 'oauth' })),
}))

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
vi.mock('#/lib/auth/api', () => ({
  hasActiveSession: vi.fn(),
  startAtprotoLogin: mocks.startAtprotoLogin,
}))
vi.mock('#/lib/analytics/client', () => ({ track: vi.fn() }))

const { Route } = await import('./login')
const Login = (Route as unknown as { component: ComponentType }).component

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

// jsdom's opaque-origin localStorage lacks the Storage methods.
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

// Via the native setter and an input event: assigning `.value` skips React.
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
  return mocks.startAtprotoLogin.mock.calls[0][0]
}

describe('where a sign-in is told to land', () => {
  it('lands on For You by default', async () => {
    markOnboarded()
    expect(await signIn()).toEqual({ handle: HANDLE, returnTo: '/' })
  })

  it('never lands on the search page, whatever page the sign-in came from', async () => {
    markOnboarded()
    saveRegion(BERLIN)
    const { returnTo } = await signIn()
    expect(returnTo).not.toBe('/events')
    expect(returnTo).toBe('/')
  })

  it('sets up a device that has never been through onboarding first', async () => {
    expect((await signIn()).returnTo).toBe('/welcome')
  })

  it('counts picks made while signed out as setup enough', async () => {
    saveInterests(['jazz'])
    expect((await signIn()).returnTo).toBe('/')
  })

  it('still honours a link that means a specific page', async () => {
    mocks.search = { returnTo: '/saved' }
    expect((await signIn()).returnTo).toBe('/saved')
  })
})
