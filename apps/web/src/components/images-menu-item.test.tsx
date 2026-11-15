// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { readCookieValue } from '#/lib/events/location-selection'
import { en } from '#/lib/i18n/messages/en'
import type { Root } from 'react-dom/client'

// The client branch of the cookie reader, for the reason
// use-feed-view.test.tsx spells out: vitest runs no Start plugin, so the
// isomorphic fallback is the server one and every write below would read back
// as "never picked".
vi.mock('#/lib/curation/stored-feed-view', () => ({
  FEED_VIEW_COOKIE: 'venue-feed-view',
  readFeedViewCookie: () => readCookieValue(document.cookie, 'venue-feed-view'),
}))

const { ImagesMenuItem } = await import('./images-menu-item')
const { clearFeedView, DEFAULT_FEED_VIEW, readFeedView, saveFeedView } =
  await import('#/lib/curation/feed-view')

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
})

let root: Root | null = null
let host: HTMLElement | null = null

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
  saveFeedView(DEFAULT_FEED_VIEW)
})

function renderItem() {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(<ImagesMenuItem />))
  const control = host.querySelector('button[role="switch"]')
  if (!control) throw new Error('no images switch')
  return control as HTMLButtonElement
}

describe('the Images menu item', () => {
  it('reads as what it is', () => {
    const control = renderItem()
    expect(host?.textContent).toContain(en['images.label'])
    // A switch, not the pair of layout buttons it replaces: one setting with
    // two states, which is what a settings menu holds.
    expect(control.getAttribute('role')).toBe('switch')
    expect(control.type).toBe('button')
  })

  it('is on before anyone touches it', () => {
    expect(renderItem().getAttribute('aria-checked')).toBe('true')
  })

  it('names the switch for the label beside it', () => {
    // The label is the row's text; without the pairing the control's only
    // accessible name is "switch".
    const control = renderItem()
    const label = host?.querySelector('label')
    expect(label?.getAttribute('for')).toBe(control.id)
    expect(control.id).not.toBe('')
  })

  it('turns images off, and back on', () => {
    const control = renderItem()
    act(() => control.click())
    expect(control.getAttribute('aria-checked')).toBe('false')
    expect(readFeedView()).toBe('list')
    act(() => control.click())
    expect(control.getAttribute('aria-checked')).toBe('true')
    expect(readFeedView()).toBe('grid')
  })

  it('matches the other rows of the account menu', () => {
    // The same icon-then-text row ThemeMenuItem and Sign out draw, so the
    // popover reads as one list rather than controls that drifted apart.
    renderItem()
    expect(host?.querySelector('svg')).not.toBeNull()
  })
})

describe('where it is mounted', () => {
  const header = readFileSync(resolve(__dirname, 'site-header.tsx'), 'utf8')

  it('sits in the account menu, beside the other preferences', () => {
    const popover = header.slice(header.indexOf('<PopoverContent'))
    expect(popover).toMatch(/<ImagesMenuItem\s*\/>/)
  })

  // This menu is the only control for a setting that reaches the signed-out
  // feeds too, so it leaves with the other device-local picks — and from the
  // same place they do, after a logout that actually succeeded. A null `user`
  // is not the same fact: a failed session read answers that too.
  it('is cleared on the way out, with the other device-local picks', () => {
    const signOut = header.slice(
      header.indexOf('async function handleSignOut'),
      header.indexOf('} catch (error)'),
    )
    expect(signOut).toContain('clearFeedView()')
    expect(signOut).toContain('clearSavedPicks()')
    expect(signOut).toContain('clearLocationSelection()')
    expect(header).not.toContain('if (!user) clearFeedView()')
  })
})

describe('clearing the setting', () => {
  it('puts images back on', () => {
    saveFeedView('list')
    expect(readFeedView()).toBe('list')
    clearFeedView()
    expect(readFeedView()).toBe(DEFAULT_FEED_VIEW)
  })

  it('deletes the cookie rather than writing the default over it', () => {
    // A year-long cookie from the account that just left is not something to
    // leave on a shared browser.
    saveFeedView('list')
    expect(document.cookie).toContain('venue-feed-view=list')
    clearFeedView()
    expect(document.cookie).not.toContain('venue-feed-view=')
  })

  it('writes nothing when there is nothing to clear', () => {
    // It runs on every signed-out page load, where almost always no cookie was
    // ever set.
    clearFeedView()
    let writes = 0
    const descriptor = Object.getOwnPropertyDescriptor(
      Document.prototype,
      'cookie',
    )
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: () => '',
      set: () => {
        writes++
      },
    })
    try {
      clearFeedView()
      expect(writes).toBe(0)
    } finally {
      delete (document as Partial<Document>).cookie
      if (descriptor) {
        Object.defineProperty(Document.prototype, 'cookie', descriptor)
      }
    }
  })
})
