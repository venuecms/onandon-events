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
      <EventFilters search={search} onApply={(patch) => patches.push(patch)} />,
    )
    return { el, patches }
  }

  it('drops only the tag pressed, keeping the others', () => {
    const { el, patches } = mount({ tag: ['drone', 'no wave', 'ambient'] })
    act(() => chip(el, 'tag', 'no wave').click())
    expect(patches).toEqual([{ tag: ['drone', 'ambient'] }])
  })

  it('drops the tag param entirely when the last one comes off', () => {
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

  it('removes a tag whose case differs from the stored one', () => {
    const { el, patches } = mount({ tag: ['Drone', 'no wave'] })
    act(() => chip(el, 'tag', 'Drone').click())
    expect(patches).toEqual([{ tag: ['no wave'] }])
  })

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
