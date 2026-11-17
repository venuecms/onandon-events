// @vitest-environment jsdom
//
// The menu and the question it asks, neither of which a static render can
// reach: Radix portals both and mounts the menu on the trigger's own events.
// What the confirm button does to the record is use-delete-event's suite.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { en } from '#/lib/i18n/messages/en'
import type { Root } from 'react-dom/client'

const remove = vi.hoisted(() => vi.fn())
const forget = vi.hoisted(() => vi.fn())
const state = vi.hoisted(() => ({
  pending: false,
  error: null as string | null,
}))

vi.mock('#/lib/events/use-delete-event', () => ({
  useEventDelete: () => ({ ...state, remove, forget }),
}))

const { EventCardMenu } = await import('./event-card-menu')

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
})

let root: Root | null = null
let container: HTMLElement | null = null

beforeEach(() => {
  remove.mockReset()
  forget.mockReset()
  state.pending = false
  state.error = null
})

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = null
  container = null
})

// jsdom ships no PointerEvent, and Radix opens this menu on `pointerdown` —
// a MouseEvent carrying the pointer fields is what React needs to route one.
// The same stand-in radius-select.test.tsx makes for the header's select.
function pointer(el: HTMLElement, type: string) {
  const event = new MouseEvent(type, { bubbles: true, button: 0 })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  Object.defineProperty(event, 'pointerType', { value: 'mouse' })
  act(() => void el.dispatchEvent(event))
}

function render(): HTMLButtonElement {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() =>
    root?.render(
      <EventCardMenu did="did:plc:author" rkey="show" name="Drone night" />,
    ),
  )
  const trigger = container.querySelector<HTMLButtonElement>(
    '[aria-haspopup="menu"]',
  )
  if (!trigger) throw new Error('the menu rendered no trigger')
  return trigger
}

// Portalled, so both of these are in the document and not in the container.
function menu(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="menu"]')
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="dialog"]')
}

function rows(): HTMLElement[] {
  return [...(menu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
}

function openMenu(): HTMLElement[] {
  pointer(render(), 'pointerdown')
  if (!menu()) throw new Error('the trigger opened no menu')
  return rows()
}

function openDialog(): HTMLElement {
  // Outside the act, deliberately: rendering inside one nests a second act in
  // the first and React stops committing (jsdom-dialog-tests lore).
  const row = openMenu()[0]
  act(() => row.click())
  const el = dialog()
  if (!el) throw new Error('the row opened no dialog')
  return el
}

function button(label: string): HTMLButtonElement {
  const el = [...(dialog()?.querySelectorAll('button') ?? [])].find(
    (b) => b.textContent === label,
  )
  if (!el) throw new Error(`no ${label} button in the dialog`)
  return el
}

describe('the event card menu', () => {
  it('offers one row, which is the delete', () => {
    expect(openMenu().map((row) => row.textContent)).toEqual([
      en['eventMenu.delete'],
    ])
    // And it asks nothing until the row is pressed.
    expect(dialog()).toBeNull()
  })

  // The item's own base rule hands a colour over only to an svg that already
  // carries one (`[&_svg:not([class*='text-'])]`), so a `[&_svg]` variant on
  // the row loses to it on specificity and the glyph paints muted grey beside
  // red text. Asserted on the element, since that is the whole of the fix.
  it('paints the delete glyph in the destructive ink, not the row', () => {
    const row = openMenu()[0]
    const glyph = row.querySelector('svg')
    expect(glyph?.getAttribute('class')).toContain('text-destructive')
    // The row keeps the base rule's own `[&_svg]` variants (pointer-events,
    // shrink, size); what it must not carry is a colour for them.
    expect(row.getAttribute('class')).not.toContain('[&_svg]:text-')
  })

  it('asks before it writes, naming the event', () => {
    const el = openDialog()
    expect(el.textContent).toContain(en['eventMenu.confirmTitle'])
    expect(el.textContent).toContain('Drone night')
    expect(remove).not.toHaveBeenCalled()
  })

  // The hazard this dialog exists for: Radix opens a keyboard-driven menu with
  // its first row focused, so without it Enter on the trigger and Enter again
  // would delete the record outright.
  it('puts Cancel under the press that opened it', () => {
    openDialog()
    expect(document.activeElement).toBe(button(en['common.cancel']))
  })

  it('deletes on the confirm button, and only there', () => {
    openDialog()
    act(() => button(en['eventMenu.confirm']).click())
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('closes on Cancel without writing, and drops the last failure', () => {
    openDialog()
    act(() => button(en['common.cancel']).click())

    expect(remove).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()
    // Or a red line from the last attempt is read out again as a fresh alert
    // the next time the dialog opens.
    expect(forget).toHaveBeenCalled()
  })

  it('says the delete is running on the button that started it', () => {
    state.pending = true
    openDialog()
    const confirm = button(en['eventMenu.deleting'])
    // Focusable while it runs: a natively disabled button is not, and the
    // focus inside an open dialog would fall to its container.
    expect(confirm.getAttribute('aria-disabled')).toBe('true')
    expect(confirm.hasAttribute('disabled')).toBe(false)
  })

  // A write that never answers must not leave a modal with no exit over a page
  // its own overlay has made inert. The write is on its way either way, and
  // the card is what reports it.
  it('can still be left while the write is in flight', () => {
    state.pending = true
    openDialog()
    expect(button(en['common.cancel']).hasAttribute('disabled')).toBe(false)

    act(() => button(en['common.cancel']).click())
    expect(dialog()).toBeNull()
  })

  it('closes on Escape while the write is in flight', () => {
    state.pending = true
    openDialog()

    act(
      () =>
        void document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        ),
    )
    expect(dialog()).toBeNull()
  })

  it('says a failed delete in the dialog, as an alert', () => {
    state.error = en['eventMenu.deleteFailed']
    const el = openDialog()
    expect(el.querySelector('[role="alert"]')?.textContent).toBe(
      en['eventMenu.deleteFailed'],
    )
    // The confirm stays pressable: a write that failed is one to try again.
    expect(button(en['eventMenu.confirm']).getAttribute('aria-disabled')).toBe(
      'false',
    )
  })
})
