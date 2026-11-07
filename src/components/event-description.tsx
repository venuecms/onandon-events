import { useEffect, useRef, useState } from 'react'
import { Markdown } from '#/components/markdown'
import { MUTED_LINK_CLASS, descriptionClampLines } from '#/lib/display'
import { EVENT_DETAIL_SPLIT_MEDIA } from '#/lib/layout'
import { cn } from '#/lib/utils'
import type { MdLinkFacet } from '#/lib/markdown'
import type { RefObject } from 'react'

// The event page's description, capped to the cover beside it (VEN-1037):
// the frame sizes the text column to the image, longer prose truncates with
// an ellipsis, and a "Read more" link at the foot expands the container.
//
// The cap is measured, not styled: description and cover sit in different
// grid tracks, so no CSS relation ties this box's height to the image's —
// and the ellipsis comes from -webkit-line-clamp, which thinks in lines, so
// the measured height arrives as whole lines (descriptionClampLines) rather
// than a max-height that would cut the last line in half. Only while the
// grid really has two tracks (EVENT_DETAIL_SPLIT_MEDIA): in the stacked
// mobile flow the cover is above the prose, and clamping to its height
// there would cut the text to whatever the photo's aspect ratio happens to
// be — three lines under a panorama, twenty under a portrait.

// Roughly the cover's height at the frame's proportions. The server cannot
// measure, so SSR text arrives already capped at this instead of flashing
// the whole description and snapping shut after hydration; the first
// client-side measurement replaces it (and removes it on a phone).
const SSR_CLAMP_LINES = 18

export function EventDescription({
  source,
  facets,
  hasCover,
  coverRef,
}: {
  source: string
  facets?: Array<MdLinkFacet>
  // Two props, not one: hasCover is knowable during server render, the ref
  // only fills in once the image commits. A ref rather than element state
  // so the hero mounting does not re-render the whole route — it is set
  // before effects run, which is all the measurement here needs.
  hasCover: boolean
  coverRef: RefObject<HTMLImageElement | null>
}) {
  const [expanded, setExpanded] = useState(false)
  const [lines, setLines] = useState<number | null>(
    hasCover ? SSR_CLAMP_LINES : null,
  )
  const [overflowing, setOverflowing] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  // The prose line-height is a constant of the stylesheet, so it is read
  // once — not per observer callback, where getComputedStyle would force a
  // style flush on every resize step.
  const lineHeightRef = useRef(0)

  // The clamp, from the cover's rendered height. Observes the cover alone:
  // watching the clamped text too would make the observer's own setState
  // re-fire it — the "loop completed with undelivered notifications" error.
  useEffect(() => {
    if (expanded) return
    const cover = coverRef.current
    if (!hasCover || !cover) {
      // Every cover candidate failed, or there never was one: nothing to
      // match, so the prose runs free.
      setLines(null)
      return
    }
    const split = window.matchMedia(EVENT_DETAIL_SPLIT_MEDIA)
    const measure = () => {
      if (!split.matches) {
        setLines(null)
        return
      }
      const capHeight = cover.getBoundingClientRect().height
      // 0 is an image that has not laid out yet, not an answer — keep the
      // current clamp until the observer reports a real height.
      if (!(capHeight > 0)) return
      if (!lineHeightRef.current) {
        const content = wrapRef.current?.firstElementChild
        if (content instanceof HTMLElement) {
          lineHeightRef.current =
            parseFloat(getComputedStyle(content).lineHeight) || 0
        }
      }
      setLines(descriptionClampLines(capHeight, lineHeightRef.current))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(cover)
    // The observer only sees the breakpoint cross when the cover's size
    // happens to change with it; the query's own event always fires.
    split.addEventListener('change', measure)
    return () => {
      observer.disconnect()
      split.removeEventListener('change', measure)
    }
  }, [hasCover, expanded, coverRef])

  const clampLines = !expanded && lines !== null ? lines : undefined
  const clamped = clampLines !== undefined

  // Whether the clamp actually hides anything — read after the render that
  // applied it, so the scrollHeight it compares is the clamped box's own.
  useEffect(() => {
    if (!clamped) {
      setOverflowing(false)
      return
    }
    const content = wrapRef.current?.firstElementChild
    if (content instanceof HTMLElement) {
      setOverflowing(content.scrollHeight > content.clientHeight + 1)
    }
  }, [clamped, lines])

  // Markdown renders no container for whitespace-only prose, so a caller
  // can lay it out with a gap and not get an empty row — these wrappers
  // must not break that contract (the route's guard is only truthiness).
  if (!source.trim()) return null

  return (
    <div className="flex flex-col gap-2">
      <div ref={wrapRef}>
        <Markdown source={source} facets={facets} clampLines={clampLines} />
      </div>
      {clamped && overflowing ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className={cn(MUTED_LINK_CLASS, 'cursor-pointer self-start')}
        >
          Read more
        </button>
      ) : null}
    </div>
  )
}
