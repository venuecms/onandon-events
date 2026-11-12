// @vitest-environment jsdom
//
// VEN-1063. The subject is an open modal — its copy, and what each of its two
// buttons does — none of which a server render can be asked about, because
// Radix mounts the content through a portal only once it is open. The rest of
// the suite stays a plain node run (see vitest.config.ts).
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { LocationConsentDialog } from './location-consent-dialog'
import type { ReactElement } from 'react'
import type { Root } from 'react-dom/client'

// React reads this off the global to decide whether `act` is allowed to run;
// it ships no ambient declaration for it.
type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
  // Radix's focus scope and scroll lock call into both while opening a modal,
  // and jsdom implements neither. Nothing asserted below depends on them.
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.scrollIntoView = () => {}
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

let root: Root | null = null
let host: HTMLElement | null = null

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

function render(ui: ReactElement) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(ui))
}

const PROPS = {
  open: true,
  locating: false,
  geoError: null,
  onConfirm: () => {},
  onDismiss: () => {},
}

function dialog() {
  const el = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')
  if (!el) throw new Error('no dialog')
  return el
}

function button(label: RegExp) {
  const el = [...dialog().querySelectorAll('button')].find((b) =>
    label.test(b.textContent),
  )
  if (!el) throw new Error(`no button matching ${label}`)
  return el
}

function click(el: HTMLElement) {
  act(() => el.click())
}

describe('the location explainer', () => {
  it('renders nothing while closed', () => {
    render(<LocationConsentDialog {...PROPS} open={false} />)
    expect(
      document.querySelector('[data-slot="dialog-content"]'),
    ).toBeNull()
  })

  // The whole reason this dialog exists: the browser's own prompt says none
  // of it, and these are the three promises the issue asks us to make.
  it('says what the location is for and where it stays', () => {
    render(<LocationConsentDialog {...PROPS} />)
    const text = dialog().textContent
    expect(text).toContain('search for events nearby')
    expect(text).toContain('not shared outside of your browser')
    expect(text).toContain('don’t keep it on our servers')
  })

  // Without this the browser's prompt arrives as a surprise on top of ours,
  // and a viewer who was not told to expect a second question dismisses it.
  it('warns that the browser will ask next', () => {
    render(<LocationConsentDialog {...PROPS} />)
    expect(dialog().textContent).toContain('browser will ask')
  })

  it('is described to a screen reader by its own copy', () => {
    render(<LocationConsentDialog {...PROPS} />)
    const title = dialog().getAttribute('aria-labelledby')
    const description = dialog().getAttribute('aria-describedby')
    expect(document.getElementById(title ?? '')?.textContent).toBeTruthy()
    expect(document.getElementById(description ?? '')?.textContent).toBeTruthy()
  })

  it('asks the browser only once the viewer agrees', () => {
    const onConfirm = vi.fn()
    render(<LocationConsentDialog {...PROPS} onConfirm={onConfirm} />)
    expect(onConfirm).not.toHaveBeenCalled()
    click(button(/share my location/i))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('offers a way out that asks the browser nothing', () => {
    const onConfirm = vi.fn()
    const onDismiss = vi.fn()
    render(
      <LocationConsentDialog
        {...PROPS}
        onConfirm={onConfirm}
        onDismiss={onDismiss}
      />,
    )
    click(button(/not now/i))
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  // The browser prompt is open and unanswered: a second confirm would start a
  // second request whose late reply overwrites the first (see useLocateMe).
  it('cannot be confirmed twice while the browser prompt is up', () => {
    const onConfirm = vi.fn()
    render(
      <LocationConsentDialog {...PROPS} locating onConfirm={onConfirm} />,
    )
    const confirm = button(/waiting for your browser/i)
    expect(confirm.disabled).toBe(true)
    click(confirm)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  // A denial is the case the issue cares about most — the browser will not
  // re-ask on its own, so the dialog has to stay up and say what happened.
  it('keeps the error and a retry in front of a viewer who was denied', () => {
    const onConfirm = vi.fn()
    render(
      <LocationConsentDialog
        {...PROPS}
        geoError="Could not get your location — check browser permissions."
        onConfirm={onConfirm}
      />,
    )
    const alert = dialog().querySelector('[role="alert"]')
    expect(alert?.textContent).toContain('check browser permissions')
    click(button(/try again/i))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
