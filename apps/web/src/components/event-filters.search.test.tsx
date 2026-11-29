// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { EventFilters } from './event-filters'
import type { EventFilters as Filters } from '#/lib/events/types'
import type { ReactElement } from 'react'
import type { Root } from 'react-dom/client'

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
})

let root: Root | null = null
let host: HTMLElement | null = null

afterEach(() => {
  const mounted = root
  if (mounted) act(() => mounted.unmount())
  host?.remove()
  root = null
  host = null
})

function render(element: ReactElement) {
  host = document.createElement('div')
  document.body.append(host)
  const mounted = createRoot(host)
  root = mounted
  act(() => mounted.render(element))
  return host
}

function mount(search: Filters) {
  const patches: Partial<Filters>[] = []
  const typing: boolean[] = []
  const el = render(
    <EventFilters
      search={search}
      onApply={(patch) => patches.push(patch)}
      onTypingChange={(next) => typing.push(next)}
    />,
  )
  return { el, patches, typing }
}

function box(within: HTMLElement) {
  const el = within.querySelector<HTMLInputElement>('input[name="q"]')
  if (!el) throw new Error('no search box')
  return el
}

function clearButton(within: HTMLElement) {
  return within.querySelector<HTMLButtonElement>(
    'button[aria-label="Clear search"]',
  )
}

// Setting `.value` directly is seen by React's value tracker as a no-op, so
// bypass it.
function type(input: HTMLInputElement, value: string) {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('clearing the search from the box', () => {
  it('shows the X only once the box has something in it', () => {
    const { el } = mount({})
    expect(clearButton(el)).toBeNull()
    type(box(el), 'drone')
    expect(clearButton(el)).not.toBeNull()
  })

  it('empties the box and drops the query', () => {
    const { el, patches } = mount({ q: 'drone' })
    expect(box(el).value).toBe('drone')
    act(() => clearButton(el)!.click())
    expect(box(el).value).toBe('')
    expect(patches).toEqual([{ q: undefined }])
  })

  it('leaves every other filter where it is', () => {
    const { el, patches } = mount({
      q: 'drone',
      tag: ['no wave'],
      artist: 'Kali Malone',
      city: 'Stockholm',
      lat: 59.3293,
      lng: 18.0686,
      radius: 100,
    })
    act(() => clearButton(el)!.click())
    expect(patches).toEqual([{ q: undefined }])
  })

  it('reports the gap it opens, and closes it when the URL catches up', () => {
    const { el, typing } = mount({ q: 'drone' })
    act(() => clearButton(el)!.click())
    expect(typing.at(-1)).toBe(true)
    act(() => {
      root!.render(
        <EventFilters
          search={{}}
          onApply={() => {}}
          onTypingChange={(next) => typing.push(next)}
        />,
      )
    })
    expect(typing.at(-1)).toBe(false)
    expect(clearButton(el)).toBeNull()
  })

  it('does not let the debounce put the query back', async () => {
    const { el, patches } = mount({ q: 'drone' })
    act(() => clearButton(el)!.click())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350))
    })
    expect(patches).toEqual([{ q: undefined }])
    expect(box(el).value).toBe('')
  })

  it('leaves the cursor in the box', () => {
    const { el } = mount({ q: 'drone' })
    const input = box(el)
    act(() => clearButton(el)!.click())
    expect(document.activeElement).toBe(input)
  })
})
