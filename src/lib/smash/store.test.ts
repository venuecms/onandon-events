import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  askToSmash,
  isSmashing,
  smashState,
  startSmashing,
  stopSmashing,
  subscribeSmash,
} from './store'

afterEach(() => stopSmashing())

describe('the smash mode phase', () => {
  it('starts off', () => {
    expect(smashState()).toEqual({ phase: 'off', muted: false })
    expect(isSmashing()).toBe(false)
  })

  // The warning comes first and the mode comes second, so that no audio
  // starts until someone has agreed to it (VEN-1073).
  it('asks before it smashes', () => {
    askToSmash()
    expect(smashState().phase).toBe('confirming')
    // Confirming is not smashing: no screenshot, no band.
    expect(isSmashing()).toBe(false)
  })

  it('smashes once the warning has been answered', () => {
    askToSmash()
    startSmashing()
    expect(smashState()).toEqual({ phase: 'smashing', muted: false })
    expect(isSmashing()).toBe(true)
  })

  // The overlay covers the account menu but leaves it tabbable, so the row
  // can still be reached mid-session. Asking again would take the page
  // someone has been breaking away from them to warn about music they can
  // already hear.
  it('refuses to ask again once it is already smashing', () => {
    askToSmash()
    startSmashing(true)
    askToSmash()
    expect(smashState()).toEqual({ phase: 'smashing', muted: true })
    expect(isSmashing()).toBe(true)
  })

  // The stage rebuilds itself when `muted` changes, so the sound is not a
  // setting a running session can be talked into changing: it would take the
  // screenshot, the holes and the floor with it. Stopping is the way out.
  it('will not change its mind about the sound mid-session', () => {
    askToSmash()
    startSmashing(false)
    startSmashing(true)
    expect(smashState()).toEqual({ phase: 'smashing', muted: false })
  })

  it('can smash with the sound left off', () => {
    askToSmash()
    startSmashing(true)
    expect(smashState()).toEqual({ phase: 'smashing', muted: true })
    expect(isSmashing()).toBe(true)
  })

  it('goes all the way back off when it is cancelled', () => {
    askToSmash()
    stopSmashing()
    expect(smashState().phase).toBe('off')
  })

  it('forgets a muted session when it ends', () => {
    startSmashing(true)
    stopSmashing()
    expect(smashState().muted).toBe(false)
    askToSmash()
    expect(smashState().muted).toBe(false)
  })

  it('tells its subscribers when it changes', () => {
    const seen = vi.fn()
    subscribeSmash(seen)
    askToSmash()
    expect(seen).toHaveBeenCalledTimes(1)
    startSmashing()
    expect(seen).toHaveBeenCalledTimes(2)
    stopSmashing()
    expect(seen).toHaveBeenCalledTimes(3)
  })

  // useSyncExternalStore re-reads on every notification, so a setter that
  // fired for an unchanged state would re-render the overlay for nothing.
  it('says nothing when moved to the state it is already in', () => {
    const seen = vi.fn()
    subscribeSmash(seen)
    stopSmashing()
    expect(seen).not.toHaveBeenCalled()
    askToSmash()
    askToSmash()
    expect(seen).toHaveBeenCalledTimes(1)
    startSmashing(true)
    startSmashing(true)
    expect(seen).toHaveBeenCalledTimes(2)
  })

  // The snapshot is compared by identity, so each state has to be the same
  // object every time or every notification looks like a change.
  it('hands out one object per state', () => {
    startSmashing()
    const loud = smashState()
    stopSmashing()
    startSmashing()
    expect(smashState()).toBe(loud)
  })

  it('stops telling a subscriber that unsubscribed', () => {
    const seen = vi.fn()
    subscribeSmash(seen)()
    askToSmash()
    expect(seen).not.toHaveBeenCalled()
  })

  // A listener that unsubscribes (or subscribes) while being notified must
  // not skip the one next to it in the set.
  it('survives a subscriber that unsubscribes mid-notification', () => {
    const second = vi.fn()
    const off = subscribeSmash(() => off())
    subscribeSmash(second)
    askToSmash()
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
