import { useEffect, useRef, useState } from 'react'
import { PunkBand } from '#/lib/smash/audio'
import { SmashStage } from '#/lib/smash/stage'
import { setSmashing, useSmashing } from '#/lib/smash/store'
import { cn } from '#/lib/utils'

// Smash mode (VEN-1067): the page as a photograph, and every click takes a
// piece of it off and throws it, over a punk band playing in the background.
//
// Mounted in the document shell and renders nothing at all until someone
// turns it on from the account menu — which also means it is absent from the
// server's HTML and from the hydration pass that has to match it, since the
// flag it reads is false on the server by construction (lib/smash/store.ts).
export function SmashMode() {
  const smashing = useSmashing()
  // A separate component so every effect below mounts with the mode and is
  // torn down with it, rather than guarding each one on the flag.
  return smashing ? <SmashStageView /> : null
}

function SmashStageView() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageRef = useRef<SmashStage | null>(null)
  const [ready, setReady] = useState(false)

  // Before the capture effect below, so the screenshot is taken of the page
  // as it will be displayed: hiding the scrollbar changes the width the
  // content has to lay out in, and a screenshot taken on the other side of
  // that would be a pixel-shifted copy of what is underneath it.
  useEffect(() => {
    const { body } = document
    const previous = body.style.overflow
    body.style.overflow = 'hidden'
    return () => {
      body.style.overflow = previous
    }
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const band = new PunkBand()
    // Still inside the click that opened the mode, which is what browsers
    // require before they will let an AudioContext make a sound.
    band.start()
    const stage = new SmashStage(canvas, band)
    stageRef.current = stage
    let live = true

    stage
      .open()
      .then(() => {
        if (live) setReady(true)
      })
      .catch((error: unknown) => {
        // A page that can't be rasterised (a tainted canvas, a blocked font)
        // has no smash mode in it. Back out rather than leave a black screen.
        console.error('smash mode could not take the page apart', error)
        if (live) setSmashing(false)
      })

    return () => {
      live = false
      stageRef.current = null
      stage.close()
      band.stop()
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSmashing(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    // data-smash is load-bearing: captureFilter drops this subtree, so the
    // screenshot is of the page and not of the blank canvas covering it.
    <div
      data-smash="stage"
      // Black behind the canvas, so the holes read as the page having been
      // broken through rather than painted over.
      className="fixed inset-0 z-50 bg-[#08080b]"
    >
      <canvas
        ref={canvasRef}
        aria-hidden
        // Pointer rather than click: it fires on the way down, so the debris
        // leaves at the moment of impact, and it covers touch without a
        // second handler.
        onPointerDown={(event) =>
          stageRef.current?.smash(event.clientX, event.clientY)
        }
        // touch-none so a drag across a phone screen smashes instead of
        // trying to scroll a page that isn't there.
        className={cn(
          'size-full touch-none select-none transition-opacity duration-150',
          ready ? 'cursor-crosshair opacity-100' : 'opacity-0',
        )}
      />
      <button
        type="button"
        onClick={() => setSmashing(false)}
        className="absolute top-4 right-4 rounded-full bg-white/10 px-4 py-2 text-sm font-medium text-white ring-1 ring-white/25 backdrop-blur transition hover:bg-white/20 focus-visible:ring-[3px] focus-visible:ring-white/60"
      >
        Stop smashing
        <span className="ml-2 text-white/60" aria-hidden>
          Esc
        </span>
      </button>
    </div>
  )
}
