// @vitest-environment jsdom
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

// jsdom ships no PointerEvent and Radix opens on `pointerdown`; React routes a
// MouseEvent carrying the pointer fields.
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
  // Outside the act: rendering inside one nests a second act and React stops
  // committing.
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
    expect(dialog()).toBeNull()
  })

  it('paints the delete glyph in the destructive ink, not the row', () => {
    const row = openMenu()[0]
    const glyph = row.querySelector('svg')
    expect(glyph?.getAttribute('class')).toContain('text-destructive')
    expect(row.getAttribute('class')).not.toContain('[&_svg]:text-')
  })

  it('asks before it writes, naming the event', () => {
    const el = openDialog()
    expect(el.textContent).toContain(en['eventMenu.confirmTitle'])
    expect(el.textContent).toContain('Drone night')
    expect(remove).not.toHaveBeenCalled()
  })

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
    expect(forget).toHaveBeenCalled()
  })

  it('says the delete is running on the button that started it', () => {
    state.pending = true
    openDialog()
    const confirm = button(en['eventMenu.deleting'])
    expect(confirm.getAttribute('aria-disabled')).toBe('true')
    expect(confirm.hasAttribute('disabled')).toBe(false)
  })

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
    expect(button(en['eventMenu.confirm']).getAttribute('aria-disabled')).toBe(
      'false',
    )
  })
})
