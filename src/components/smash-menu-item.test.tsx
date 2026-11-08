// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { SmashMenuItem } from './smash-menu-item'
import { SMASH_MARKER } from '#/lib/smash/capture'
import { isSmashing, stopSmashing } from '#/lib/smash/store'
import type { Root } from 'react-dom/client'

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
  stopSmashing()
})

function renderItem() {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(<SmashMenuItem />))
  const button = host.querySelector('button')
  if (!button) throw new Error('no smash mode button')
  return button
}

describe('the Smash mode menu item', () => {
  it('reads as what it is', () => {
    expect(renderItem().textContent).toContain('Smash mode')
  })

  // Straight into the mode (VEN-1073). This used to open a dialog about the
  // volume first, which existed because the mode played a synthesised punk
  // band; nothing makes a sound now, so there is nothing to warn about.
  it('smashes when it is clicked', () => {
    const button = renderItem()
    expect(isSmashing()).toBe(false)
    act(() => button.click())
    expect(isSmashing()).toBe(true)
  })

  // Clicking it twice is one person clicking twice, not a toggle: by the
  // second click the overlay is already over this menu. The way out is the
  // overlay's own button, or Escape.
  it('stays smashing if it is clicked again', () => {
    const button = renderItem()
    act(() => button.click())
    act(() => button.click())
    expect(isSmashing()).toBe(true)
  })

  // The overlay covers the whole page, so a menu left open under it just
  // sits there until the next click somewhere else.
  it('tells the menu it is done, so it can close', () => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    let picked = 0
    act(() => root!.render(<SmashMenuItem onPicked={() => picked++} />))
    const button = host.querySelector('button')!
    act(() => button.click())
    expect(picked).toBe(1)
    expect(isSmashing()).toBe(true)
  })

  it('matches the other rows of the account menu', () => {
    const button = renderItem()
    // Same ghost-button shape ThemeMenuItem and Sign out use, so the popover
    // reads as one list rather than three controls that drifted apart.
    expect(button.className).toContain('w-full')
    expect(button.className).toContain('justify-start')
    expect(button.querySelector('svg')).not.toBeNull()
  })
})

describe('where it is mounted', () => {
  const header = readFileSync(resolve(__dirname, 'site-header.tsx'), 'utf8')

  it('sits in the account menu, beside the other preferences', () => {
    const popover = header.slice(header.indexOf('<PopoverContent'))
    expect(popover).toMatch(/<SmashMenuItem\b/)
  })

  // The menu has to be controlled for the row to be able to shut it, which
  // is a thing a header could lose in a refactor without noticing.
  it('is given a way to close the menu behind the overlay', () => {
    expect(header).toMatch(/<Popover open=\{\w+\} onOpenChange=\{\w+\}>/)
    expect(header).toMatch(/<SmashMenuItem onPicked=/)
  })

  // The row shuts the menu and enters the mode in one click, and Radix keeps
  // a closing popover mounted for its fade — so the screenshot is taken with
  // a half-faded account menu still on screen. captureFilter drops any
  // data-smash subtree, which is how it stays out of the glass (VEN-1073).
  it('is marked so the closing menu stays out of the screenshot', () => {
    const popover = header.slice(
      header.indexOf('<PopoverContent'),
      header.indexOf('</PopoverContent>'),
    )
    expect(popover).toContain(`${SMASH_MARKER}="menu"`)
  })
})

describe('where the overlay is mounted', () => {
  const rootRoute = readFileSync(
    resolve(__dirname, '..', 'routes', '__root.tsx'),
    'utf8',
  )

  // In the shell for the same reason <Analytics /> is: it owns a screenshot
  // of the page, and a navigation remounting it would photograph the page
  // again mid-smash.
  it('lives in the root document shell, not in the routed layout', () => {
    expect(rootRoute).toMatch(/<SmashMode\s*\/>/)
    const shell = rootRoute.slice(rootRoute.indexOf('function RootDocument'))
    expect(shell).toMatch(/<SmashMode\s*\/>/)
  })
})
