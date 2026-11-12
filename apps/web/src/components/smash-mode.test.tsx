// @vitest-environment jsdom
//
// The overlay's lifecycle. The canvas work is mocked out — jsdom has neither
// a 2d context nor layout — so what is asserted here is the wiring: that the
// mode is absent until asked for, that it opens with nothing in front of it
// (VEN-1073), that a click reaches the simulation with the coordinates it was
// given, that there are two ways out, and that leaving puts the page back the
// way it was found.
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
import { SMASH_MARKER } from '#/lib/smash/capture'
import { isSmashing, startSmashing, stopSmashing } from '#/lib/smash/store'
import type { ReactElement } from 'react'
import type { Root } from 'react-dom/client'

const stages: Array<FakeStage> = []

class FakeStage {
  opened = 0
  closed = 0
  smashes: Array<[number, number]> = []
  // Held so a test can decide when the capture lands, and whether it lands
  // at all.
  settle!: () => void
  reject!: (error: Error) => void
  constructor(readonly canvas: HTMLCanvasElement) {
    stages.push(this)
  }
  open() {
    this.opened++
    return new Promise<void>((resolve, fail) => {
      this.settle = () => resolve()
      this.reject = fail
    })
  }
  smash(x: number, y: number) {
    this.smashes.push([x, y])
    return true
  }
  close() {
    this.closed++
  }
}

vi.mock('#/lib/smash/stage', () => ({ SmashStage: FakeStage }))

const { SmashMode } = await import('./smash-mode')

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }

beforeAll(() => {
  ;(globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true
})

let root: Root | null = null
let host: HTMLElement | null = null

function render(ui: ReactElement) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(ui))
}

beforeEach(() => {
  stages.length = 0
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
  stopSmashing()
  document.body.removeAttribute('style')
})

function overlay() {
  return document.querySelector<HTMLElement>(`[${SMASH_MARKER}]`)
}

function canvasEl() {
  const el = overlay()?.querySelector('canvas')
  if (!el) throw new Error('smash mode has no canvas')
  return el
}

function exitButton() {
  const el = overlay()?.querySelector('button')
  if (!el) throw new Error('smash mode has no way out')
  return el
}

// The capture resolves a promise, so the render that reacts to it lands in a
// microtask — an async act is what flushes it.
async function turnOn() {
  act(() => startSmashing())
  await act(async () => stages[0].settle())
}

// On the document, not on window: a real keypress bubbles up through both,
// and a dialog's listener would be Radix's on the document.
function press(key: string) {
  act(
    () =>
      void document.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true }),
      ),
  )
}

describe('smash mode', () => {
  it('renders nothing at all until it is asked for', () => {
    render(<SmashMode />)
    expect(overlay()).toBeNull()
    expect(stages).toHaveLength(0)
  })

  // The mode used to open a dialog about its volume first, because it played
  // a synthesised punk band (VEN-1073). It makes no sound at all now, so the
  // menu row goes straight in and nothing stands in front of it.
  it('opens with nothing to agree to first', async () => {
    render(<SmashMode />)
    await turnOn()
    expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull()
    expect(overlay()).not.toBeNull()
  })

  it('takes the page apart when it is turned on', async () => {
    render(<SmashMode />)
    await turnOn()
    expect(overlay()).not.toBeNull()
    expect(stages[0].opened).toBe(1)
  })

  // The overlay is mounted while the screenshot is being taken, and the
  // screenshot is of the live document — so the subtree has to carry the
  // marker captureFilter excludes, or the page photographs this canvas.
  it('marks itself so it stays out of its own screenshot', async () => {
    render(<SmashMode />)
    await turnOn()
    expect(overlay()!.hasAttribute(SMASH_MARKER)).toBe(true)
    expect(canvasEl().closest(`[${SMASH_MARKER}]`)).toBe(overlay())
  })

  // Nothing is shown until the capture lands: a visible black canvas over a
  // live page is just a page that went blank.
  it('stays invisible until the screenshot is ready', async () => {
    render(<SmashMode />)
    act(() => startSmashing())
    expect(canvasEl().className).toContain('opacity-0')
    expect(canvasEl().className).not.toContain('cursor-crosshair')
    await act(async () => stages[0].settle())
    expect(canvasEl().className).toContain('opacity-100')
    expect(canvasEl().className).toContain('cursor-crosshair')
  })

  it('smashes where the pointer went down', async () => {
    render(<SmashMode />)
    await turnOn()
    act(
      () =>
        void canvasEl().dispatchEvent(
          new PointerEvent('pointerdown', {
            bubbles: true,
            clientX: 412,
            clientY: 277,
          }),
        ),
    )
    expect(stages[0].smashes).toEqual([[412, 277]])
  })

  it('holds the page still, and gives the scroll back on the way out', async () => {
    render(<SmashMode />)
    await turnOn()
    expect(document.body.style.overflow).toBe('hidden')
    act(() => stopSmashing())
    expect(document.body.style.overflow).toBe('')
  })

  it('leaves on Escape', async () => {
    render(<SmashMode />)
    await turnOn()
    press('Escape')
    expect(isSmashing()).toBe(false)
    expect(overlay()).toBeNull()
  })

  it('ignores any other key', async () => {
    render(<SmashMode />)
    await turnOn()
    press('Enter')
    press('x')
    expect(isSmashing()).toBe(true)
  })

  it('offers a button to leave by, for anyone not reaching for Escape', async () => {
    render(<SmashMode />)
    await turnOn()
    expect(exitButton().textContent).toContain('Stop smashing')
    act(() => exitButton().click())
    expect(isSmashing()).toBe(false)
  })

  it('shuts the simulation down on the way out', async () => {
    render(<SmashMode />)
    await turnOn()
    act(() => stopSmashing())
    expect(stages[0].closed).toBe(1)
  })

  it('shuts it down when the whole document goes away', async () => {
    render(<SmashMode />)
    await turnOn()
    act(() => root!.unmount())
    expect(stages[0].closed).toBe(1)
  })

  // A page that can't be rasterised — a tainted canvas, a font that won't
  // inline — leaves an opaque black overlay over a working site. Backing out
  // is the only acceptable answer.
  it('backs out if the page cannot be photographed', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<SmashMode />)
    act(() => startSmashing())
    await act(async () => {
      stages[0].reject(new Error('tainted canvas'))
    })
    expect(isSmashing()).toBe(false)
    expect(overlay()).toBeNull()
    expect(document.body.style.overflow).toBe('')
    expect(quiet).toHaveBeenCalled()
    quiet.mockRestore()
  })

  // Turning it on, off and on again must photograph the page afresh rather
  // than reuse a stage whose canvas is gone.
  it('starts over when it is turned on a second time', async () => {
    render(<SmashMode />)
    await turnOn()
    act(() => stopSmashing())
    act(() => startSmashing())
    expect(stages).toHaveLength(2)
    expect(stages[1].canvas).not.toBe(stages[0].canvas)
  })
})
