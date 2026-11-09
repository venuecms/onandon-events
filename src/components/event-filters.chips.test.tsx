// @vitest-environment jsdom
//
// What the active-filter chips actually do when pressed, which no server
// render can see. VEN-1081 removed the tag and artist pickers, and with them
// the one control that could take a single tag back off — so "this chip drops
// its own filter and leaves the rest alone" is the behaviour standing in for
// what the pickers used to guarantee. The chips are plain buttons, so unlike
// the Radix popup in radius-select.test.tsx this needs no DOM shims.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { EventFilters } from './event-filters'
import type { EventFilters as Filters } from '#/lib/events/types'
import type { ReactElement } from 'react'
import type { Root } from 'react-dom/client'

// React reads this off the global to decide whether `act` is allowed to run;
// it ships no ambient declaration for it.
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

// The chip for a filter's value, by the accessible name the component gives
// it — which names the kind too, so `?tag=online&mode=online` is two
// distinguishable buttons rather than two called the same thing.
function chip(
  within: HTMLElement,
  kind: 'tag' | 'artist' | 'location' | 'mode',
  value: string,
) {
  const found = within.querySelector<HTMLButtonElement>(
    `button[aria-label="Remove ${kind} filter ${value}"]`,
  )
  if (!found) throw new Error(`no ${kind} chip for ${value}`)
  return found
}

describe('removing an active filter from its chip', () => {
  function mount(search: Filters) {
    const patches: Partial<Filters>[] = []
    const el = render(
      <EventFilters
        search={search}
        onApply={(patch) => patches.push(patch)}
        onClear={() => patches.push({})}
      />,
    )
    return { el, patches }
  }

  it('drops only the tag pressed, keeping the others', () => {
    const { el, patches } = mount({ tag: ['drone', 'no wave', 'ambient'] })
    act(() => chip(el, 'tag', 'no wave').click())
    expect(patches).toEqual([{ tag: ['drone', 'ambient'] }])
  })

  it('drops the tag param entirely when the last one comes off', () => {
    // Not an empty list: `?tag=` with nothing in it would leave
    // hasFilterParams claiming something still narrows the feed, so Clear
    // would sit there with nothing left to clear.
    const { el, patches } = mount({ tag: ['drone'] })
    act(() => chip(el, 'tag', 'drone').click())
    expect(patches).toEqual([{ tag: undefined }])
  })

  it('drops the artist without touching the tags', () => {
    const { el, patches } = mount({ tag: ['drone'], artist: 'Kali Malone' })
    act(() => chip(el, 'artist', 'Kali Malone').click())
    expect(patches).toEqual([{ artist: undefined }])
  })

  it('leaves the query and the location alone', () => {
    // The whole point of a per-filter chip over Clear, which drops all three.
    const { el, patches } = mount({
      q: 'fylkingen',
      tag: ['drone'],
      lat: 59.3293,
      lng: 18.0686,
      city: 'Stockholm',
    })
    act(() => chip(el, 'tag', 'drone').click())
    expect(patches).toEqual([{ tag: undefined }])
  })

  // A tag is case-folded for comparison but shown as the URL spells it, so a
  // chip must still find its own value to remove.
  it('removes a tag whose case differs from the stored one', () => {
    const { el, patches } = mount({ tag: ['Drone', 'no wave'] })
    act(() => chip(el, 'tag', 'Drone').click())
    expect(patches).toEqual([{ tag: ['no wave'] }])
  })

  // location and mode lost their controls before the pickers did, and the
  // store still applies both — so they get chips on the same grounds.
  it('drops the location filter', () => {
    const { el, patches } = mount({ location: 'Inkonst' })
    act(() => chip(el, 'location', 'Inkonst').click())
    expect(patches).toEqual([{ location: undefined }])
  })

  it('drops the mode filter', () => {
    const { el, patches } = mount({ mode: 'online' })
    act(() => chip(el, 'mode', 'online').click())
    expect(patches).toEqual([{ mode: undefined }])
  })

  it('removes one filter per press when several are set', () => {
    const { el, patches } = mount({
      tag: ['drone'],
      artist: 'Kali Malone',
      location: 'Inkonst',
      mode: 'online',
    })
    act(() => chip(el, 'mode', 'online').click())
    act(() => chip(el, 'location', 'Inkonst').click())
    expect(patches).toEqual([{ mode: undefined }, { location: undefined }])
  })
})
