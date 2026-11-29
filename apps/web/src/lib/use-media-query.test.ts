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
    const onMatches = vi.fn()
    observeMedia(fakeList(true), onMatches, false)
    expect(onMatches.mock.calls).toEqual([[true]])
  })

  it('reports every crossing of the breakpoint, in both directions', () => {
    const list = fakeList(false)
    const onMatches = vi.fn()
    observeMedia(list, onMatches, false)
    list.set(true)
    list.set(false)
    expect(onMatches.mock.calls).toEqual([[false], [true], [false]])
  })

  it('removes its listener on cleanup', () => {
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
      const onMatches = vi.fn()
      const stop = observeMedia({ matches: false }, onMatches, fallback)
      expect(onMatches.mock.calls).toEqual([[false]])
      expect(stop).not.toThrow()
    },
  )

  it.each([[true], [false]])(
    'falls back to %s when there is no list at all',
    (fallback) => {
      const onMatches = vi.fn()
      expect(() => observeMedia(null, onMatches, fallback)()).not.toThrow()
      expect(onMatches.mock.calls).toEqual([[fallback]])
    },
  )
})

describe('matchMediaList', () => {
  it('answers null where there is no window', () => {
    expect(typeof window).toBe('undefined')
    expect(matchMediaList('(min-width: 64rem)')).toBeNull()
  })

  // lib.dom types matchMedia as always present, so only the try/catch guards these.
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
