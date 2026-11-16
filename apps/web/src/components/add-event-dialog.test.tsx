// @vitest-environment jsdom
//
// The compose dialog is a form in a portal: what it publishes, and when the
// button that publishes it is live, cannot be read off a server render.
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
import { AddEventDialog } from './add-event-dialog'
import { createEvent } from '#/lib/events/functions'
import type { ReactElement } from 'react'
import type { Root } from 'react-dom/client'

// Statically imported above so the component and this file share the mocked
// module: a dynamic import inside `act` resolves after the assertions.
vi.mock('#/lib/events/functions', () => ({ createEvent: vi.fn() }))

const navigate = vi.fn(async () => {})
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ navigate }) }))

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
  // Radix reaches for both while opening a modal; jsdom implements neither,
  // and nothing asserted here depends on them.
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.scrollIntoView = () => {}
})

let root: Root | null = null
let host: HTMLElement | null = null

beforeEach(() => {
  vi.mocked(createEvent).mockReset()
  navigate.mockClear()
})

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

function labelled(text: string): HTMLInputElement | HTMLTextAreaElement {
  const label = [...document.querySelectorAll('label')].find(
    (node) => node.textContent === text,
  )
  if (!label) throw new Error(`no field labelled ${text}`)
  const field = document.getElementById(label.htmlFor)
  if (!(
    field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
  )) {
    throw new Error(`${text} does not label a field`)
  }
  return field
}

// React tracks the value it last wrote, so assigning through the element's own
// setter is ignored; the prototype's is what a keystroke goes through.
function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(field, value)
  act(() => {
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function press(field: Element, key: string) {
  act(() => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })
}

function publishButton(): HTMLButtonElement {
  const button = [...document.querySelectorAll('button')].find(
    (node) => node.type === 'submit',
  )
  if (!button) throw new Error('no publish button')
  return button
}

async function submit() {
  const form = document.querySelector('form')
  if (!form) throw new Error('no compose form')
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
}

function openDialog(onOpenChange = vi.fn()) {
  render(<AddEventDialog open onOpenChange={onOpenChange} />)
  return onOpenChange
}

describe('AddEventDialog', () => {
  it('cannot publish an event with no title', () => {
    openDialog()
    expect(publishButton().disabled).toBe(true)
    type(labelled('Title'), 'Drone night')
    expect(publishButton().disabled).toBe(false)
  })

  it('commits a tag as a chip on Enter and takes it off again', () => {
    openDialog()
    const tags = labelled('Tags')
    type(tags, '#Drone')
    press(tags, 'Enter')
    expect(
      [...document.querySelectorAll('li')].map((li) => li.textContent),
    ).toEqual(['Drone'])
    expect(tags.value).toBe('')
    act(() => {
      document.querySelector<HTMLButtonElement>('li button')?.click()
    })
    expect(document.querySelectorAll('li')).toHaveLength(0)
  })

  it('publishes the basics and lands on the event that was written', async () => {
    vi.mocked(createEvent).mockResolvedValue({
      did: 'did:plc:author',
      rkey: '3kcompose',
      uri: 'at://did:plc:author/community.lexicon.calendar.event/3kcompose',
    })
    const onOpenChange = openDialog()
    type(labelled('Title'), '  Drone night ')
    type(labelled('Description'), 'Four hours of it')
    type(labelled('Location'), 'Fylkingen')
    const tags = labelled('Tags')
    type(tags, 'drone')
    press(tags, 'Enter')
    await submit()

    expect(vi.mocked(createEvent).mock.calls[0]?.[0]).toEqual({
      data: {
        name: 'Drone night',
        description: 'Four hours of it',
        location: 'Fylkingen',
        startsAt: undefined,
        tags: ['drone'],
        image: undefined,
      },
    })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(navigate).toHaveBeenCalledWith({
      to: '/events/$did/$rkey',
      params: { did: 'did:plc:author', rkey: '3kcompose' },
    })
  })

  // A failed write must leave the draft where the viewer can retry it, not
  // close the dialog over the words they just typed.
  it('keeps the draft and says so when the write fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(createEvent).mockRejectedValue(new Error('PDS unreachable'))
    const onOpenChange = openDialog()
    type(labelled('Title'), 'Drone night')
    await submit()

    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'The event could not be published. Try again.',
    )
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
    expect(labelled('Title').value).toBe('Drone night')
  })
})
