import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { accountActivityQuery, activityQuery } from './queries'
import type { ActivityPayload } from './types'

const payload: ActivityPayload = { signedIn: true, items: [], degraded: false }

type StaleTimeFn = Extract<
  ReturnType<typeof activityQuery>['staleTime'],
  (...args: never) => unknown
>

function staleTimeFor(
  data: ActivityPayload | undefined,
): ReturnType<StaleTimeFn> {
  const { staleTime } = activityQuery('did:plc:alice')
  if (typeof staleTime !== 'function') {
    throw new Error('expected a per-entry resolver')
  }
  return staleTime({ state: { data } } as Parameters<StaleTimeFn>[0])
}

describe('activityQuery', () => {
  it('keys the entry by the viewer, so a logout cannot serve the wrong feed', () => {
    const alice = activityQuery('did:plc:alice').queryKey
    const bob = activityQuery('did:plc:bob').queryKey
    expect(alice).not.toEqual(bob)
    expect(alice).toEqual(['activity', 'did:plc:alice'])
    expect(activityQuery(null).queryKey).toEqual(['activity', ''])
  })

  it('holds a healthy answer long enough for the tap after a hover to be free', () => {
    expect(staleTimeFor(payload)).toBeGreaterThan(0)
  })

  it('never holds on to a degraded answer', () => {
    expect(staleTimeFor({ ...payload, degraded: true })).toBe(0)
    expect(staleTimeFor(undefined)).toBe(0)
  })

  it('never holds on to an answer that disagrees about who is looking', () => {
    expect(staleTimeFor({ ...payload, signedIn: false })).toBe(0)
    const { staleTime } = activityQuery(null)
    if (typeof staleTime !== 'function') {
      throw new Error('expected a per-entry resolver')
    }
    const signedOut = (data: ActivityPayload) =>
      staleTime({ state: { data } } as Parameters<StaleTimeFn>[0])
    expect(signedOut(payload)).toBe(0)
    expect(signedOut({ ...payload, signedIn: false })).toBeGreaterThan(0)
  })

  it('never re-reads on window focus', () => {
    expect(activityQuery('did:plc:alice').refetchOnWindowFocus).toBe(false)
  })

  it('answers the navigation that follows a preload from the preload fetch', async () => {
    let calls = 0
    const client = new QueryClient()
    const options = {
      ...activityQuery('did:plc:alice'),
      queryFn: () => {
        calls++
        return Promise.resolve(payload)
      },
    }
    await client.fetchQuery(options)
    await client.fetchQuery(options)
    expect(calls).toBe(1)
    expect(client.getQueryData(options.queryKey)).toEqual(payload)
  })
})

describe('accountActivityQuery (VEN-1037)', () => {
  const DID = 'did:plc:fylkingen'

  it('keys the entry by account and viewer', () => {
    expect(accountActivityQuery(DID, 'did:plc:alice').queryKey).toEqual([
      'activity',
      'account',
      DID,
      'did:plc:alice',
    ])
    expect(accountActivityQuery(DID, null).queryKey).toEqual([
      'activity',
      'account',
      DID,
      '',
    ])
  })

  it('refuses to keep the answers activityQuery refuses', () => {
    const { staleTime } = accountActivityQuery(DID, 'did:plc:alice')
    if (typeof staleTime !== 'function') {
      throw new Error('expected a per-entry resolver')
    }
    type AccountStaleTimeFn = Extract<
      ReturnType<typeof accountActivityQuery>['staleTime'],
      (...args: never) => unknown
    >
    const resolve = (data: ActivityPayload | undefined) =>
      staleTime({ state: { data } } as Parameters<AccountStaleTimeFn>[0])
    expect(resolve(payload)).toBeGreaterThan(0)
    expect(resolve({ ...payload, degraded: true })).toBe(0)
    expect(resolve({ ...payload, signedIn: false })).toBe(0)
    expect(resolve(undefined)).toBe(0)
  })

  it('never refetches on focus, same as the viewer-scoped feed', () => {
    expect(accountActivityQuery(DID, null).refetchOnWindowFocus).toBe(false)
  })
})
