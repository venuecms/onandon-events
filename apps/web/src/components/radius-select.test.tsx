// @vitest-environment jsdom
//
// The only DOM-environment suite in the app: VEN-1057 was a bug in an open
// popup — the list rendered, but a thousand pixels away from the control that
// opened it — and nothing a server render can see would have caught it. The
// rest of the suite stays a plain node run (see vitest.config.ts).
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { RadiusSelect } from './radius-select'
import { DEFAULT_RADIUS_KM, RADIUS_OPTIONS } from '#/lib/events/filter'
import type { ReactElement } from 'react'
import type { Root } from 'react-dom/client'

// Stockholm: the coordinates a Near Me grant would write.
const LOCATED = { lat: 59.33, lng: 18.06 }

// React reads this off the global to decide whether `act` is allowed to run;
// it ships no ambient declaration for it.
type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
  // jsdom implements neither pointer capture nor layout, and Radix Select
  // calls into both while opening. Nothing asserted below depends on them.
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

// The part of the trigger's label that a phone doesn't get. Found by the
// class rather than by a test id, because the class is the behaviour: no
// stylesheet runs here, so `hidden sm:inline` is the only record of which
// viewports see it.
function unit() {
  const el = trigger().querySelector<HTMLElement>('.hidden.sm\\:inline')
  if (!el) throw new Error(`no viewport-gated unit in "${trigger().innerHTML}"`)
  return el
}

// jsdom ships no PointerEvent, and Radix drives this control entirely off
// pointer events — it opens on `pointerdown` and commits a mouse choice on
// `pointerup`, so neither `.click()` alone nor a MouseEvent would reach it.
// A MouseEvent carrying the pointer fields is what React needs to route one.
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

    // A bare city label gives a radius nothing to size either.
    rerender(<RadiusSelect search={{ city: 'Berlin' }} onChange={() => {}} />)
    expect(document.querySelector('[data-slot="select-trigger"]')).toBeNull()

    rerender(<RadiusSelect search={LOCATED} onChange={() => {}} />)
    expect(trigger().textContent).toContain(`${DEFAULT_RADIUS_KM} km`)
  })

  it('labels the circle actually searched, not the raw param', () => {
    // `?radius=0` matches nothing, so effectiveRadiusKm falls back — and the
    // trigger has to say what the feed did, not what the URL holds.
    render(
      <RadiusSelect search={{ ...LOCATED, radius: 0 }} onChange={() => {}} />,
    )
    expect(trigger().getAttribute('aria-label')).toBe(
      `Search radius: ${DEFAULT_RADIUS_KM} km`,
    )
  })

  // VEN-1085 follow-up: "let's also remove the km in the radius selector for
  // mobile". The header row on a phone is the location label — already
  // truncated to 6rem — this control, and the account menu, so the unit is
  // the one word in it the number beside it already implies.
  it('drops the unit on a phone and keeps it in the accessible name', () => {
    render(<RadiusSelect search={LOCATED} onChange={() => {}} />)
    // What is left once the gated elements are gone, which is what a phone
    // renders. Exact, not a `not.toContain('km')`: a second copy of the unit
    // written outside the span would leave both the class and the word in
    // place. The separating space is asserted with it — it lives inside the
    // hidden element precisely so it leaves with it, rather than trailing
    // off the number as "100 ".
    const clone = trigger().cloneNode(true) as HTMLElement
    for (const gated of clone.querySelectorAll('.hidden')) gated.remove()
    expect(clone.textContent).toBe(String(DEFAULT_RADIUS_KM))
    // Dropped from the label alone. A screen reader has no width to run out
    // of, and "Search radius: 100" is a count of something, not a distance.
    expect(trigger().getAttribute('aria-label')).toBe(
      `Search radius: ${DEFAULT_RADIUS_KM} km`,
    )
    // And the list spells it out whatever the viewport — a popover has the
    // room, and "Within 250" on its own names no unit at all.
    openList()
    expect(items().map((i) => i.textContent)).toEqual(
      RADIUS_OPTIONS.map((r) => `Within ${r} km`),
    )
  })

  it('leaves the desktop label the plain string it has always been', () => {
    // The unit is inline inside the label rather than a flex item beside the
    // number, so a desktop still renders one run of text separated by one
    // word space. As its own item the trigger's `gap-1` would do the
    // separating instead — 4px against the ~3.5px space it replaced, which
    // is a visible retouch of a control this change was not asked to move.
    render(<RadiusSelect search={LOCATED} onChange={() => {}} />)
    expect(unit().textContent).toBe(' km')
    expect(unit().parentElement?.textContent).toBe(`${DEFAULT_RADIUS_KM} km`)
    // And the number is in there with it, not a sibling of the span: a flex
    // item each is exactly what the line above has to rule out.
    expect(unit().parentElement).not.toBe(trigger())
  })

  // The reported symptom: "it's disabled for some reason and I can't actually
  // choose something different there."
  it('is not disabled', () => {
    render(<RadiusSelect search={LOCATED} onChange={() => {}} />)
    expect((trigger() as HTMLButtonElement).disabled).toBe(false)
    expect(trigger().getAttribute('aria-disabled')).toBeNull()
    expect(trigger().getAttribute('data-disabled')).toBeNull()
  })

  // No stylesheet runs in this environment, so the classes are the only place
  // these rules are visible — worth pinning anyway, because each one is a
  // separate way SelectTrigger dims itself for a form field and each one on
  // its own is enough to make the control read as dead beside the live
  // location label. Radix marks the trigger `data-placeholder` whenever the
  // value is empty, which here means "hasn't chosen yet", and the chevron is
  // dimmed twice over by half-opacity and the muted icon colour.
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

  // The regression itself. SelectContent defaults to `item-aligned`, which
  // places the list by measuring a SelectValue node and the selected item.
  // This trigger renders its own label instead of a SelectValue and starts
  // with no selection, so Radix found neither, bailed out of positioning
  // altogether, and left the list fixed at the corner of the viewport — open,
  // but nowhere near the control that opened it. The popper takes its
  // position from the trigger and needs neither, and its wrapper is what says
  // which of the two ran.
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

  // Why the select is controlled by the *explicit* radius and sits empty
  // while only the default is in force: Radix fires onValueChange only when
  // the value changes, so controlling it with the effective radius would make
  // the default — the one already displayed — the single choice that silently
  // did nothing, and that is the one that has to be written down to survive
  // DEFAULT_RADIUS_KM changing later, as it did in VEN-1100.
  it('reports a deliberate pick of the default too', () => {
    const picked: number[] = []
    render(<RadiusSelect search={LOCATED} onChange={(km) => picked.push(km)} />)
    openList()
    pick(`Within ${DEFAULT_RADIUS_KM} km`)
    expect(picked).toEqual([DEFAULT_RADIUS_KM])
  })
})
