// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { LocationConsentDialog } from './location-consent-dialog'
import type { ReactElement } from 'react'
import type { Root } from 'react-dom/client'

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
  // jsdom has no pointer capture or scrollIntoView, which Radix calls while
  // opening a modal.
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

  it('says what the location is for and where it stays', () => {
    render(<LocationConsentDialog {...PROPS} />)
    const text = dialog().textContent
    expect(text).toContain('search for events nearby')
    expect(text).toContain('not shared outside of your browser')
    expect(text).toContain('don’t keep it on our servers')
  })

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
