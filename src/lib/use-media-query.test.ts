import { describe, expect, it, vi } from 'vitest'
import { matchMediaList, observeMedia } from './use-media-query'
import type { MediaQueryListLike } from './use-media-query'

function fakeList(matches: boolean) {
  const listeners = new Set<() => void>()
  const list: MediaQueryListLike & {
    set: (next: boolean) => void
    listenerCount: () => number
  } = {
    matches,
    addEventListener: (_type, listener) => {
      listeners.add(listener)
    },
    removeEventListener: (_type, listener) => {
      listeners.delete(listener)
    },
    set: (next) => {
      list.matches = next
      for (const listener of listeners) listener()
    },
    listenerCount: () => listeners.size,
  }
  return list
}

describe('observeMedia', () => {
  it('reports the current match before any change arrives', () => {
    // The whole point of the hook: a component that starts at "unknown" has
    // to learn the answer at mount, not on the first resize.
    const onMatches = vi.fn()
    observeMedia(fakeList(true), onMatches, false)
    expect(onMatches.mock.calls).toEqual([[true]])
  })

  it('reports every crossing of the breakpoint, in both directions', () => {
    // A tablet rotated into landscape reveals a `hidden lg:block` column that
    // CSS was hiding; a one-shot read at mount would leave it empty forever.
    const list = fakeList(false)
    const onMatches = vi.fn()
    observeMedia(list, onMatches, false)
    list.set(true)
    list.set(false)
    expect(onMatches.mock.calls).toEqual([[false], [true], [false]])
  })

  it('removes its listener on cleanup', () => {
    // An effect that re-runs (or a column that unmounts) must not leave a
    // setState pointing at a dead component behind.
    const list = fakeList(false)
    const onMatches = vi.fn()
    const stop = observeMedia(list, onMatches, false)
    expect(list.listenerCount()).toBe(1)
    stop()
    expect(list.listenerCount()).toBe(0)
    list.set(true)
    expect(onMatches.mock.calls).toEqual([[false]])
  })

  it.each([[true], [false]])(
    'keeps a list it cannot subscribe to, rather than guessing %s',
    (fallback) => {
      // Safari before 14 carried only the legacy addListener, and a shim may
      // carry neither — but `matches` is still a real answer, and discarding
      // it would hand the caller its fallback instead. For the activity
      // column that fallback is `true`, so a phone behind such a shim would
      // pay the heaviest read in the app for an aside it never paints.
      const onMatches = vi.fn()
      const stop = observeMedia({ matches: false }, onMatches, fallback)
      expect(onMatches.mock.calls).toEqual([[false]])
      // And no throw on the way in or out, which is what calling an absent
      // addEventListener from an effect would do — on a route with an
      // errorComponent, replacing the whole landing page.
      expect(stop).not.toThrow()
    },
  )

  it.each([[true], [false]])(
    'falls back to %s when there is no list at all',
    (fallback) => {
      // It has to answer *something*. This only runs from an effect, so a
      // caller left at "unknown" here cannot tell that apart from "the effect
      // hasn't run" — and a gate keyed on the answer would then never act.
      // Which way to fail is the caller's call, not this function's.
      const onMatches = vi.fn()
      expect(() => observeMedia(null, onMatches, fallback)()).not.toThrow()
      expect(onMatches.mock.calls).toEqual([[fallback]])
    },
  )
})

describe('matchMediaList', () => {
  it('answers null where there is no window', () => {
    // This file runs in node, which is also what SSR looks like.
    expect(typeof window).toBe('undefined')
    expect(matchMediaList('(min-width: 64rem)')).toBeNull()
  })

  // lib.dom declares matchMedia as always present, so neither of these can be
  // guarded by a type check — only by the try/catch.
  it.each([
    [
      'denied',
      {
        get matchMedia() {
          throw new Error('denied')
        },
      },
    ],
    ['absent', {}],
    ['answering with no usable matches', { matchMedia: () => ({}) }],
    ['answering with something that is not a list', { matchMedia: () => 1 }],
  ])('answers null rather than throwing when matchMedia is %s', (_, win) => {
    const globals = globalThis as { window?: unknown }
    globals.window = win
    try {
      expect(matchMediaList('(min-width: 64rem)')).toBeNull()
    } finally {
      delete globals.window
    }
  })

  it('returns a usable list when the query can be observed', () => {
    // The other side of the guard above: a real MediaQueryList must survive
    // it, or the column would never fetch anywhere.
    const globals = globalThis as { window?: unknown }
    const list = fakeList(true)
    globals.window = { matchMedia: () => list }
    try {
      const resolved = matchMediaList('(min-width: 64rem)')
      expect(resolved).not.toBeNull()
      const onMatches = vi.fn()
      observeMedia(resolved, onMatches, false)
      expect(onMatches.mock.calls).toEqual([[true]])
    } finally {
      delete globals.window
    }
  })
})
