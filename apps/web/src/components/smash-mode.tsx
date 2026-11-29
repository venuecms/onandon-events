import { useEffect, useRef, useState } from 'react'
import { SmashStage } from '#/lib/smash/stage'
import { stopSmashing, useSmashing } from '#/lib/smash/store'
import { cn } from '#/lib/utils'
import { useTranslate } from '#/lib/i18n/context'

// Renders nothing until turned on; the flag is false on the server, so it is
// absent from SSR and hydration.
export function SmashMode() {
  return useSmashing() ? <SmashStageView /> : null
}

function SmashStageView() {
  const t = useTranslate()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageRef = useRef<SmashStage | null>(null)
  const [ready, setReady] = useState(false)

  // Before the capture effect: hiding the scrollbar changes the layout width
  // the screenshot must match.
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
    const stage = new SmashStage(canvas)
    stageRef.current = stage
    let live = true

    stage
      .open()
      .then(() => {
        if (live) setReady(true)
      })
      .catch((error: unknown) => {
        console.error('smash mode could not take the page apart', error)
        if (live) stopSmashing()
      })

    return () => {
      live = false
      stageRef.current = null
      stage.close()
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') stopSmashing()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    // data-smash is load-bearing: captureFilter drops this subtree from the
    // screenshot.
    <div
      data-smash="stage"
      className="fixed inset-0 z-50 bg-[#08080b]"
    >
      <canvas
        ref={canvasRef}
        aria-hidden
        onPointerDown={(event) =>
          stageRef.current?.smash(event.clientX, event.clientY)
        }
        className={cn(
          'size-full touch-none select-none transition-opacity duration-150',
          ready ? 'cursor-crosshair opacity-100' : 'opacity-0',
        )}
      />
      <button
        type="button"
        onClick={() => stopSmashing()}
        className="absolute top-4 right-4 rounded-full bg-white/10 px-4 py-2 text-sm font-medium text-white ring-1 ring-white/25 backdrop-blur transition hover:bg-white/20 focus-visible:ring-[3px] focus-visible:ring-white/60"
      >
        {t('smash.stop')}
        <span className="ml-2 text-white/60" aria-hidden>
          Esc
        </span>
      </button>
    </div>
  )
}
