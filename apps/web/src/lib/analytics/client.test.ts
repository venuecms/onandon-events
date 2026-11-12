import { describe, expect, it, vi } from 'vitest'
import { MAX_QUEUED_EVENTS, createAnalytics } from './client'
import type { AnalyticsSink } from './client'

function fakeSink() {
  const captured: Array<[string, Record<string, unknown> | undefined]> = []
  const inits: Array<[string, unknown]> = []
  const sink: AnalyticsSink = {
    init: (token, config) => inits.push([token, config]),
    capture: (name, properties) => captured.push([name, properties]),
  }
  return { sink, captured, inits }
}

const SETTINGS = { token: 'phc_abc', config: { api_host: 'https://x.example' } }

describe('createAnalytics', () => {
  it('initialises the SDK with the settings it was given', async () => {
    const { sink, inits } = fakeSink()
    const analytics = createAnalytics({
      settings: SETTINGS,
      load: () => Promise.resolve(sink),
    })

    await analytics.start()

    expect(inits).toEqual([['phc_abc', SETTINGS.config]])
  })

  it('never loads the SDK when analytics is unconfigured', async () => {
    // The local-dev and no-env-var case. posthog-js is a dynamic import, so
    // not calling the loader is also what keeps it out of the bytes a dev
    // machine downloads.
    const load = vi.fn()
    const analytics = createAnalytics({ settings: null, load })

    await analytics.start()
    analytics.track('sign in started', {})

    expect(load).not.toHaveBeenCalled()
  })

  it('loads once however many times it is started', async () => {
    // The mounting component's effect can run twice under StrictMode, and
    // posthog.init() a second time is not free.
    const { sink, inits } = fakeSink()
    const load = vi.fn(() => Promise.resolve(sink))
    const analytics = createAnalytics({ settings: SETTINGS, load })

    await Promise.all([analytics.start(), analytics.start()])
    await analytics.start()

    expect(load).toHaveBeenCalledTimes(1)
    expect(inits).toHaveLength(1)
  })

  it('captures an event straight through once started', async () => {
    const { sink, captured } = fakeSink()
    const analytics = createAnalytics({
      settings: SETTINGS,
      load: () => Promise.resolve(sink),
    })
    await analytics.start()

    analytics.track('event save toggled', {
      did: 'did:plc:a',
      rkey: 'r1',
      saved: true,
    })

    expect(captured).toEqual([
      ['event save toggled', { did: 'did:plc:a', rkey: 'r1', saved: true }],
    ])
  })

  it('holds events captured while the SDK is still loading, in order', async () => {
    // The SDK arrives over the network a moment after hydration, and a click
    // in that window is exactly the kind of first-interaction signal worth
    // having. Dropping it would make the numbers quietly wrong rather than
    // visibly missing.
    const { sink, captured } = fakeSink()
    let release = () => {}
    const loaded = new Promise<AnalyticsSink>((resolve) => {
      release = () => resolve(sink)
    })
    const analytics = createAnalytics({
      settings: SETTINGS,
      load: () => loaded,
    })

    const started = analytics.start()
    analytics.track('sign in started', {})
    analytics.track('venue follow toggled', {
      did: 'did:plc:v',
      following: true,
    })
    expect(captured).toEqual([])

    release()
    await started

    expect(captured.map(([name]) => name)).toEqual([
      'sign in started',
      'venue follow toggled',
    ])
  })

  it('holds events captured before start is ever called', async () => {
    const { sink, captured } = fakeSink()
    const analytics = createAnalytics({
      settings: SETTINGS,
      load: () => Promise.resolve(sink),
    })

    analytics.track('sign in started', {})
    await analytics.start()

    expect(captured).toHaveLength(1)
  })

  it('bounds the queue so a page that never starts cannot grow it forever', async () => {
    const { sink, captured } = fakeSink()
    const analytics = createAnalytics({
      settings: SETTINGS,
      load: () => Promise.resolve(sink),
    })

    for (let i = 0; i < MAX_QUEUED_EVENTS + 25; i++) {
      analytics.track('sign in started', {})
    }
    await analytics.start()

    expect(captured).toHaveLength(MAX_QUEUED_EVENTS)
  })

  describe('when analytics cannot work', () => {
    it('survives a loader that rejects', async () => {
      // An ad blocker, a CSP rule, or an offline first paint. Analytics is
      // never load-bearing: a failed load has to leave the page working.
      const onError = vi.fn()
      const analytics = createAnalytics({
        settings: SETTINGS,
        load: () => Promise.reject(new Error('blocked')),
        onError,
      })

      await expect(analytics.start()).resolves.toBeUndefined()
      expect(() => analytics.track('sign in started', {})).not.toThrow()
      expect(onError).toHaveBeenCalledTimes(1)
    })

    it('drops the queue when the load fails, rather than holding it forever', async () => {
      const analytics = createAnalytics({
        settings: SETTINGS,
        load: () => Promise.reject(new Error('blocked')),
        onError: () => {},
      })

      analytics.track('sign in started', {})
      await analytics.start()

      // Nothing to assert against a sink that never arrived; the point is
      // that a blocked page doesn't retain every event for its lifetime.
      expect(analytics.pendingCount()).toBe(0)
    })

    it('survives init throwing', async () => {
      const onError = vi.fn()
      const analytics = createAnalytics({
        settings: SETTINGS,
        load: () =>
          Promise.resolve({
            init: () => {
              throw new Error('bad token')
            },
            capture: () => {},
          }),
        onError,
      })

      await expect(analytics.start()).resolves.toBeUndefined()
      expect(onError).toHaveBeenCalledTimes(1)
    })

    it('survives capture throwing, because track is called from click handlers', async () => {
      // `track` sits inside save/follow/RSVP handlers. If a capture failure
      // propagated it would surface to the viewer as the action failing.
      const onError = vi.fn()
      const analytics = createAnalytics({
        settings: SETTINGS,
        load: () =>
          Promise.resolve({
            init: () => {},
            capture: () => {
              throw new Error('nope')
            },
          }),
        onError,
      })
      await analytics.start()

      expect(() => analytics.track('sign in started', {})).not.toThrow()
      expect(onError).toHaveBeenCalledTimes(1)
    })

    it('survives a queued event failing to capture on flush', async () => {
      const onError = vi.fn()
      const { captured } = fakeSink()
      let calls = 0
      const analytics = createAnalytics({
        settings: SETTINGS,
        load: () =>
          Promise.resolve({
            init: () => {},
            capture: (name: string) => {
              calls++
              if (calls === 1) throw new Error('nope')
              captured.push([name, undefined])
            },
          }),
        onError,
      })

      analytics.track('sign in started', {})
      analytics.track('venue follow toggled', {
        did: 'did:plc:v',
        following: true,
      })
      await expect(analytics.start()).resolves.toBeUndefined()

      // The second queued event still goes out: one bad payload must not
      // discard the rest of the flush.
      expect(captured).toEqual([['venue follow toggled', undefined]])
      expect(onError).toHaveBeenCalledTimes(1)
    })
  })
})
