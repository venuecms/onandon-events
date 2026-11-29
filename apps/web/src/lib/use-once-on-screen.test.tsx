// @vitest-environment jsdom
//
// The render-phase latches. They are three lines each and they hold a property
// a reader of the component cannot see: that a value which arrived once cannot
// be taken away by a later render. What they guard against is a payload
// answering again with less — `fetchOnboarding` degrades its viewer half to
// `prefs: null` rather than failing — and the symptom is a panel swapping the
// rows someone is reading for a worse set.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { useEverTrue, useFirstKnown } from '#/lib/use-once-on-screen'
import type { Root } from 'react-dom/client'

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
})

let root: Root | null = null

afterEach(() => {
  act(() => root?.unmount())
  root = null
})

/** Every value the hook returned, in render order. */
function renders<T>(hook: () => T, inputs: ReadonlyArray<unknown>): Array<T> {
  const seen: Array<T> = []
  function Probe() {
    seen.push(hook())
    return null
  }
  const host = document.createElement('div')
  root = createRoot(host)
  for (const _pass of inputs) {
    act(() => root?.render(<Probe />))
  }
  return seen
}

describe('useFirstKnown', () => {
  it('keeps the first value that was not null', () => {
    const inputs = ['stockholm', null, 'berlin']
    let next = 0
    const out = renders(
      () => useFirstKnown(inputs[next++] ?? null, 'did:plc:a'),
      inputs,
    )

    expect(out).toEqual(['stockholm', 'stockholm', 'stockholm'])
  })

  it('passes null through until something arrives', () => {
    const inputs = [null, null, 'stockholm']
    let next = 0
    const out = renders(
      () => useFirstKnown(inputs[next++] ?? null, 'did:plc:a'),
      inputs,
    )

    expect(out).toEqual([null, null, 'stockholm'])
  })

  // The whole reason it takes a key: a sign-out under a live component would
  // otherwise keep answering with the account's value — the previous viewer's
  // region ranking the rows the next one is shown.
  it('forgets what it knew when the value stops being theirs', () => {
    const passes = [
      { of: 'did:plc:a', value: 'stockholm' },
      { of: 'did:plc:a', value: null },
      { of: null, value: null },
      { of: 'did:plc:b', value: 'berlin' },
    ]
    let next = 0
    const out = renders(() => {
      const pass = passes[next++]
      return useFirstKnown(pass.value, pass.of)
    }, passes)

    expect(out).toEqual(['stockholm', 'stockholm', null, 'berlin'])
  })
})

describe('useEverTrue', () => {
  it('stays true once it has been true', () => {
    const inputs = [false, true, false]
    let next = 0
    const out = renders(() => useEverTrue(inputs[next++] ?? false), inputs)

    expect(out).toEqual([false, true, true])
  })
})
