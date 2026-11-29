// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { RadiusSelect } from './radius-select'
import { DEFAULT_RADIUS_KM, RADIUS_OPTIONS } from '#/lib/events/filter'
import type { ReactElement } from 'react'
import type { Root } from 'react-dom/client'

const LOCATED = { lat: 59.33, lng: 18.06 }

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
  // jsdom has no pointer capture or layout, which Radix calls into while
  // opening.
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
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

function rerender(ui: ReactElement) {
  act(() => root!.render(ui))
}

function trigger() {
  const el = document.querySelector<HTMLElement>('[data-slot="select-trigger"]')
  if (!el) throw new Error('no radius trigger')
  return el
}

function items() {
  return [
    ...document.querySelectorAll<HTMLElement>('[data-slot="select-item"]'),
  ]
}

function unit() {
  const el = trigger().querySelector<HTMLElement>('.hidden.sm\\:inline')
  if (!el) throw new Error(`no viewport-gated unit in "${trigger().innerHTML}"`)
  return el
}

// jsdom ships no PointerEvent and Radix opens on `pointerdown`; React routes a
// MouseEvent carrying the pointer fields.
function pointer(el: HTMLElement, type: string) {
  const event = new MouseEvent(type, { bubbles: true, button: 0 })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  Object.defineProperty(event, 'pointerType', { value: 'mouse' })
  act(() => void el.dispatchEvent(event))
}

function openList() {
  pointer(trigger(), 'pointerdown')
}

function pick(label: string) {
  const item = items().find((i) => i.textContent === label)
  if (!item) throw new Error(`no option ${label} in ${items().length} items`)
  pointer(item, 'pointermove')
  pointer(item, 'pointerup')
}

describe('the header radius select', () => {
  it('is offered only once there are coordinates to size', () => {
    render(<RadiusSelect search={{}} onChange={() => {}} />)
    expect(document.querySelector('[data-slot="select-trigger"]')).toBeNull()

    rerender(<RadiusSelect search={{ city: 'Berlin' }} onChange={() => {}} />)
    expect(document.querySelector('[data-slot="select-trigger"]')).toBeNull()

    rerender(<RadiusSelect search={LOCATED} onChange={() => {}} />)
    expect(trigger().textContent).toContain(`${DEFAULT_RADIUS_KM} km`)
  })

  it('labels the circle actually searched, not the raw param', () => {
    render(
      <RadiusSelect search={{ ...LOCATED, radius: 0 }} onChange={() => {}} />,
    )
    expect(trigger().getAttribute('aria-label')).toBe(
      `Search radius: ${DEFAULT_RADIUS_KM} km`,
    )
  })

  it('drops the unit on a phone and keeps it in the accessible name', () => {
    render(<RadiusSelect search={LOCATED} onChange={() => {}} />)
    const clone = trigger().cloneNode(true) as HTMLElement
    for (const gated of clone.querySelectorAll('.hidden')) gated.remove()
    expect(clone.textContent).toBe(String(DEFAULT_RADIUS_KM))
    expect(trigger().getAttribute('aria-label')).toBe(
      `Search radius: ${DEFAULT_RADIUS_KM} km`,
    )
    openList()
    expect(items().map((i) => i.textContent)).toEqual(
      RADIUS_OPTIONS.map((r) => `Within ${r} km`),
    )
  })

  it('leaves the desktop label the plain string it has always been', () => {
    render(<RadiusSelect search={LOCATED} onChange={() => {}} />)
    expect(unit().textContent).toBe(' km')
    expect(unit().parentElement?.textContent).toBe(`${DEFAULT_RADIUS_KM} km`)
    expect(unit().parentElement).not.toBe(trigger())
  })

  it('is not disabled', () => {
    render(<RadiusSelect search={LOCATED} onChange={() => {}} />)
    expect((trigger() as HTMLButtonElement).disabled).toBe(false)
    expect(trigger().getAttribute('aria-disabled')).toBeNull()
    expect(trigger().getAttribute('data-disabled')).toBeNull()
  })

  it('does not grey itself out before a radius has been chosen', () => {
    render(<RadiusSelect search={LOCATED} onChange={() => {}} />)
    expect(trigger().hasAttribute('data-placeholder')).toBe(true)
    for (const override of [
      'data-[placeholder]:text-foreground',
      '[&_svg]:opacity-100',
      "[&_svg:not([class*='text-'])]:text-current",
    ]) {
      expect(trigger().className).toContain(override)
    }
  })

  it('offers the same radii as the search page', () => {
    render(<RadiusSelect search={LOCATED} onChange={() => {}} />)
    openList()
    expect(items().map((i) => i.textContent)).toEqual(
      RADIUS_OPTIONS.map((r) => `Within ${r} km`),
    )
  })

  it('anchors the list to the trigger rather than to the viewport', () => {
    render(<RadiusSelect search={LOCATED} onChange={() => {}} />)
    openList()
    const content = document.querySelector('[data-slot="select-content"]')
    expect(content).not.toBeNull()
    expect(
      content!.closest('[data-radix-popper-content-wrapper]'),
    ).not.toBeNull()
  })

  it('reports the radius that was picked', () => {
    const picked: number[] = []
    render(<RadiusSelect search={LOCATED} onChange={(km) => picked.push(km)} />)
    openList()
    pick('Within 250 km')
    expect(picked).toEqual([250])
  })

  it('reports a deliberate pick of the default too', () => {
    const picked: number[] = []
    render(<RadiusSelect search={LOCATED} onChange={(km) => picked.push(km)} />)
    openList()
    pick(`Within ${DEFAULT_RADIUS_KM} km`)
    expect(picked).toEqual([DEFAULT_RADIUS_KM])
  })
})
