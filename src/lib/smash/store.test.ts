import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isSmashing, setSmashing, subscribeSmash } from './store'

afterEach(() => setSmashing(false))

describe('the smash mode flag', () => {
  it('starts off', () => {
    expect(isSmashing()).toBe(false)
  })

  it('turns on and off', () => {
    setSmashing(true)
    expect(isSmashing()).toBe(true)
    setSmashing(false)
    expect(isSmashing()).toBe(false)
  })

  it('tells its subscribers when it changes', () => {
    const seen = vi.fn()
    subscribeSmash(seen)
    setSmashing(true)
    expect(seen).toHaveBeenCalledTimes(1)
    setSmashing(false)
    expect(seen).toHaveBeenCalledTimes(2)
  })

  // useSyncExternalStore re-reads on every notification, so a setter that
  // fired for an unchanged value would re-render the overlay for nothing.
  it('says nothing when set to the value it already has', () => {
    const seen = vi.fn()
    subscribeSmash(seen)
    setSmashing(false)
    expect(seen).not.toHaveBeenCalled()
    setSmashing(true)
    setSmashing(true)
    expect(seen).toHaveBeenCalledTimes(1)
  })

  it('stops telling a subscriber that unsubscribed', () => {
    const seen = vi.fn()
    subscribeSmash(seen)()
    setSmashing(true)
    expect(seen).not.toHaveBeenCalled()
  })

  // A listener that unsubscribes (or subscribes) while being notified must
  // not skip the one next to it in the set.
  it('survives a subscriber that unsubscribes mid-notification', () => {
    const second = vi.fn()
    const off = subscribeSmash(() => off())
    subscribeSmash(second)
    setSmashing(true)
    expect(second).toHaveBeenCalledTimes(1)
  })
})

// The one requirement in the issue that is about *absence*: "when you reload,
// smash mode should be turned off". Module memory gets that for free, and the
// only way to lose it is for someone to helpfully add persistence later.
describe('smash mode does not survive a reload', () => {
  it('writes the flag nowhere a new document could read it back', () => {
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
