import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isSmashing,
  startSmashing,
  stopSmashing,
  subscribeSmash,
} from './store'

afterEach(() => stopSmashing())

describe('the smash mode flag', () => {
  it('starts off', () => {
    expect(isSmashing()).toBe(false)
  })

  it('goes on when it is started', () => {
    startSmashing()
    expect(isSmashing()).toBe(true)
  })

  it('goes off again when it is stopped', () => {
    startSmashing()
    stopSmashing()
    expect(isSmashing()).toBe(false)
  })

  // The overlay covers the account menu but leaves it tabbable, so the row
  // can still be reached mid-session. Starting again would be a second
  // SmashStageView: a new screenshot, taken of the overlay now covering the
  // page, and the holes and glass of the running session thrown away.
  it('is a no-op to start while it is already running', () => {
    const seen = vi.fn()
    startSmashing()
    subscribeSmash(seen)
    startSmashing()
    expect(isSmashing()).toBe(true)
    expect(seen).not.toHaveBeenCalled()
  })

  it('tells its subscribers when it changes', () => {
    const seen = vi.fn()
    subscribeSmash(seen)
    startSmashing()
    expect(seen).toHaveBeenCalledTimes(1)
    stopSmashing()
    expect(seen).toHaveBeenCalledTimes(2)
  })

  // useSyncExternalStore re-reads on every notification, so a setter that
  // fired for an unchanged state would re-render the overlay for nothing.
  it('says nothing when moved to the state it is already in', () => {
    const seen = vi.fn()
    subscribeSmash(seen)
    stopSmashing()
    expect(seen).not.toHaveBeenCalled()
  })

  it('stops telling a subscriber that unsubscribed', () => {
    const seen = vi.fn()
    subscribeSmash(seen)()
    startSmashing()
    expect(seen).not.toHaveBeenCalled()
  })

  // A listener that unsubscribes (or subscribes) while being notified must
  // not skip the one next to it in the set.
  it('survives a subscriber that unsubscribes mid-notification', () => {
    const second = vi.fn()
    const off = subscribeSmash(() => off())
    subscribeSmash(second)
    startSmashing()
    expect(second).toHaveBeenCalledTimes(1)
  })
})

// The one requirement in the issue that is about *absence*: "when you reload,
// smash mode should be turned off". Module memory gets that for free, and the
// only way to lose it is for someone to helpfully add persistence later.
describe('smash mode does not survive a reload', () => {
  it('writes the phase nowhere a new document could read it back', () => {
    const source = readFileSync(new URL('./store.ts', import.meta.url), 'utf8')
    for (const store of [
      'localStorage',
      'sessionStorage',
      'document.cookie',
      'indexedDB',
      'client-prefs',
      'history.replaceState',
      'location.hash',
    ]) {
      expect(source).not.toContain(store)
    }
  })
})
