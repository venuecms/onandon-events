import { useEffect, useRef, useState } from 'react'
import { Markdown } from '#/components/markdown'
import {
  MUTED_LINK_CLASS,
  clipVerdict,
  clipVerdictIsFinal,
  recoverClippedScroll,
} from '#/lib/display'
import { cn } from '#/lib/utils'
import { useTranslate } from '#/lib/i18n/context'
import type { DescriptionClip } from '#/lib/display'
import type { MdLinkFacet } from '#/lib/markdown'

export function EventDescription({
  source,
  facets,
  clip,
  onExpand,
  onMeasured,
}: {
  source: string
  facets?: Array<MdLinkFacet>
  clip: DescriptionClip
  onExpand: () => void
  onMeasured: (overflowing: boolean) => void
}) {
  // Reset during render on a cap change, not in the effect: the effect runs
  // after paint, a frame late.
  const [measured, setMeasured] = useState<{
    clip: DescriptionClip
    overflowing: boolean | null
  }>({ clip, overflowing: null })
  if (measured.clip !== clip) setMeasured({ clip, overflowing: null })
  const overflowing = measured.clip === clip ? measured.overflowing : null
  const t = useTranslate()
  const proseRef = useRef<HTMLDivElement | null>(null)
  const clipped = clip !== 'none'

  // A webfont swap can reflow the prose inside a box of the same size, which
  // the observers miss.
  useEffect(() => {
    const prose = proseRef.current
    if (!clipped || !prose) {
      setMeasured((m) =>
        m.clip === clip && m.overflowing === null
          ? m
          : { clip, overflowing: null },
      )
      return
    }
    let fontsReady = false
    const measure = () => {
      const verdict = clipVerdict({
        overflowY: getComputedStyle(prose).overflowY,
        scrollHeight: prose.scrollHeight,
        clientHeight: prose.clientHeight,
      })
      // Same object when unchanged: React bails out on Object.is.
      setMeasured((m) =>
        m.clip === clip && m.overflowing === verdict
          ? m
          : { clip, overflowing: verdict },
      )
      if (verdict !== null && clipVerdictIsFinal(verdict, fontsReady)) {
        onMeasured(verdict)
      }
    }
    measure()
    // No feedback loop: text overflowing the taller box still overflows the
    // shorter one.
    const observer = new ResizeObserver(measure)
    observer.observe(prose)
    if (prose.firstElementChild) observer.observe(prose.firstElementChild)
    let live = true
    void document.fonts.ready.then(() => {
      if (!live) return
      fontsReady = true
      measure()
    })
    return () => {
      live = false
      observer.disconnect()
    }
  }, [clip, clipped, onMeasured])

  // `overflow: hidden` keeps the scrollport, so find-in-page can scroll the clipped
  // box; expanding brings it back. On scroll, not focus: find-in-page fires no focus.
  const onClipScrolled = () => {
    const prose = proseRef.current
    if (prose && recoverClippedScroll(prose)) onExpand()
  }

  // Markdown renders nothing for whitespace-only prose; the wrappers must not
  // add an empty row.
  if (!source.trim()) return null

  return (
    <div
      className={cn(
        'flex flex-col gap-2',
        clip === 'cover' && 'lg:absolute lg:inset-0',
      )}
    >
      <div
        ref={proseRef}
        onScroll={clipped ? onClipScrolled : undefined}
        className={cn(
          // A flex item's min height is its content; without `min-h-0` this
          // overruns the cover.
          clip === 'cover' && 'lg:min-h-0 lg:flex-1 lg:overflow-hidden',
          clip === 'height' && 'lg:max-h-[32rem] lg:overflow-hidden',
          // With scripting off nothing can lift the cap, so there is none.
          clip === 'height' &&
            'noscript:lg:max-h-none noscript:lg:overflow-visible noscript:lg:[mask-image:none]',
          // Until measured, so the fade ships in the server's frame.
          clip === 'cover' &&
            overflowing !== false &&
            'lg:mask-b-from-[calc(100%-min(4rem,33%))]',
          // From the cap, not the box: a max-height box shorter than the cap
          // would fade uncut text.
          clip === 'height' &&
            overflowing !== false &&
            'lg:mask-b-from-[28rem] lg:mask-b-to-[32rem]',
        )}
      >
        <Markdown source={source} facets={facets} />
      </div>
      {clipped && overflowing === true ? (
        <button
          type="button"
          onClick={onExpand}
          className={cn(MUTED_LINK_CLASS, 'cursor-pointer self-start')}
        >
          {t('common.readMore')}
        </button>
      ) : null}
    </div>
  )
}
