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

  it('survives a subscriber that unsubscribes mid-notification', () => {
    const second = vi.fn()
    const off = subscribeSmash(() => off())
    subscribeSmash(second)
    startSmashing()
    expect(second).toHaveBeenCalledTimes(1)
  })
})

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
