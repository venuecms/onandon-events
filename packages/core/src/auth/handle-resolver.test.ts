import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AtprotoDid,
  HandleResolver,
  ResolvedHandle,
} from '@atproto/oauth-client-node'
import {
  createLoginHandleResolver,
  withResolveDeadline,
} from './handle-resolver.ts'

const DID: AtprotoDid = 'did:plc:urqehlh7mtzmazpzonvctckk'
const OTHER_DID: AtprotoDid = 'did:plc:z72i7hdynmk6r22z27h6tvur'

function stub(
  impl: (handle: string) => Promise<ResolvedHandle>,
): HandleResolver & { resolve: ReturnType<typeof vi.fn> } {
  return { resolve: vi.fn(impl) }
}

const found = (did: AtprotoDid) => stub(async () => did)
const missing = () => stub(async () => null)
const broken = (message = 'boom') =>
  stub(() => Promise.reject(new Error(message)))

describe('createLoginHandleResolver', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('answers from the authoritative resolver without touching the app view', async () => {
    const appView = found(OTHER_DID)
    const resolver = createLoginHandleResolver(found(DID), appView)

    await expect(resolver.resolve('alice.example.com')).resolves.toBe(DID)
    expect(appView.resolve).not.toHaveBeenCalled()
  })

  it('falls back to the app view when DNS and well-known find nothing', async () => {
    const resolver = createLoginHandleResolver(missing(), found(DID))

    await expect(resolver.resolve('alice.example.com')).resolves.toBe(DID)
  })

  it('falls back to the app view when authoritative resolution throws', async () => {
    const resolver = createLoginHandleResolver(broken(), found(DID))

    await expect(resolver.resolve('alice.example.com')).resolves.toBe(DID)
  })

  it('reports no match when neither source knows the handle', async () => {
    const resolver = createLoginHandleResolver(missing(), missing())

    await expect(resolver.resolve('nope.example.com')).resolves.toBeNull()
  })

  it('throws rather than reporting no match when the app view is down', async () => {
    const resolver = createLoginHandleResolver(missing(), broken('xrpc'))

    await expect(resolver.resolve('alice.example.com')).rejects.toThrow('xrpc')
  })

  it('throws when both resolution strategies fail', async () => {
    const resolver = createLoginHandleResolver(broken('dns'), broken('xrpc'))

    await expect(resolver.resolve('alice.example.com')).rejects.toThrow('xrpc')
  })

  it('propagates the abort instead of falling back', async () => {
    const controller = new AbortController()
    const appView = found(DID)
    const resolver = createLoginHandleResolver(
      stub(() => {
        controller.abort()
        return Promise.reject(new Error('aborted'))
      }),
      appView,
    )

    await expect(
      resolver.resolve('alice.example.com', { signal: controller.signal }),
    ).rejects.toThrow()
    expect(appView.resolve).not.toHaveBeenCalled()
  })

  it('passes resolution options through to both resolvers', async () => {
    const authoritative = missing()
    const appView = found(DID)
    const resolver = createLoginHandleResolver(authoritative, appView)
    const options = { noCache: true }

    await resolver.resolve('alice.example.com', options)

    expect(authoritative.resolve).toHaveBeenCalledWith(
      'alice.example.com',
      options,
    )
    expect(appView.resolve).toHaveBeenCalledWith('alice.example.com', options)
  })
})

describe('withResolveDeadline', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('passes a resolution straight through', async () => {
    const resolver = withResolveDeadline(found(DID), 1000)

    await expect(resolver.resolve('alice.example.com')).resolves.toBe(DID)
  })

  it('gives the resolver a deadline the caller did not supply', async () => {
    const authoritative = found(DID)
    await withResolveDeadline(authoritative, 1000).resolve('alice.example.com')

    expect(authoritative.resolve.mock.calls[0]?.[1]?.signal).toBeInstanceOf(
      AbortSignal,
    )
  })

  it('settles when the resolver ignores the signal entirely', async () => {
    vi.useFakeTimers()
    const resolver = withResolveDeadline(
      stub(() => new Promise(() => {})),
      1000,
    )

    // Attached before advancing, or the rejection counts as unhandled.
    const settled = expect(
      resolver.resolve('alice.example.com'),
    ).rejects.toThrow('handle resolution timed out')
    await vi.advanceTimersByTimeAsync(1000)

    await settled
  })

  it('still honours a caller signal that fires first', async () => {
    const controller = new AbortController()
    const resolver = withResolveDeadline(
      stub(
        (_handle) =>
          new Promise((_resolve, reject) =>
            controller.signal.addEventListener('abort', () =>
              reject(new Error('aborted')),
            ),
          ),
      ),
      60_000,
    )

    const settled = expect(
      resolver.resolve('alice.example.com', { signal: controller.signal }),
    ).rejects.toThrow('aborted')
    controller.abort()

    await settled
  })
})
