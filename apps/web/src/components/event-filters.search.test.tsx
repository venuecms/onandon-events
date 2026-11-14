// @vitest-environment jsdom
//
// The search box's own behaviour, which no server render can see: the Search
// button is gone (the box searches as you type, so it only ever re-asked the
// question already answered) and so is Clear, whose job the leading icon took
// — a magnifying glass until there is something to clear, an X after that.
//
// What matters about that X is what it does *not* do. The button it replaced
// reset every filter at once; this one owns the query alone, because it lives
// inside the box the query is typed into. Every other filter has its own way
// off — a chip each for tag, artist, location and mode, "Clear location" for
// the geo triple — so nothing is left without one.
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

// React listens at the root, so setting `.value` and dispatching is not
// enough on its own — the value tracker has to be bypassed or React reads
// the change as a no-op and never calls onChange.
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

  // Pressed, it empties the box and drops `q` from the URL at once rather
  // than waiting out the as-you-type debounce: a press is not a keystroke.
  it('empties the box and drops the query', () => {
    const { el, patches } = mount({ q: 'drone' })
    expect(box(el).value).toBe('drone')
    act(() => clearButton(el)!.click())
    expect(box(el).value).toBe('')
    expect(patches).toEqual([{ q: undefined }])
  })

  // The filters the Clear button used to take with it. Each has its own chip
  // or line now, and this press must leave every one of them alone.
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

  // The route hides the results while the box and the URL disagree. A press
  // opens that gap exactly as a keystroke does, so the stale results must not
  // sit there looking settled until the navigation lands.
  it('reports the gap it opens, and closes it when the URL catches up', () => {
    const { el, typing } = mount({ q: 'drone' })
    act(() => clearButton(el)!.click())
    expect(typing.at(-1)).toBe(true)
    // The navigation arrives: `q` is gone from the URL, and the box already
    // agrees with it.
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

  // The debounce remembers the last value this component pushed so it can
  // tell its own navigations from external ones. A press has to record the
  // cleared query there too, or 300ms later the timer wakes up against a
  // `search.q` the navigation has not replaced yet and puts the text back.
  it('does not let the debounce put the query back', async () => {
    const { el, patches } = mount({ q: 'drone' })
    act(() => clearButton(el)!.click())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350))
    })
    expect(patches).toEqual([{ q: undefined }])
    expect(box(el).value).toBe('')
  })

  // Focus stays in the box: the press is the start of typing a different
  // search far more often than it is the end of searching.
  it('leaves the cursor in the box', () => {
    const { el } = mount({ q: 'drone' })
    const input = box(el)
    act(() => clearButton(el)!.click())
    expect(document.activeElement).toBe(input)
  })
})
