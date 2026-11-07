import { useEffect, useRef, useState } from 'react'
import { Markdown } from '#/components/markdown'
import { MUTED_LINK_CLASS } from '#/lib/display'
import { cn } from '#/lib/utils'
import type { MdLinkFacet } from '#/lib/markdown'

// The event page's description, capped to the cover beside it (VEN-1037):
// longer prose stops at the image's bottom edge, and a "Read more" link on
// that same edge expands it.
//
// The cap is CSS, not a measurement (VEN-1046). The prose is taken out of
// flow — `absolute inset-0` inside the stretched grid cell the cover sizes
// (EVENT_DETAIL_PROSE_CELL) — so it contributes no height of its own and
// the row stays exactly as tall as the image however long the description
// is. Inside that box the text takes the space that is left after the link
// at its foot, which is what puts the link on the image's bottom edge. The
// first pass instead observed the image with a ResizeObserver and turned its
// height into a -webkit-line-clamp count: the server could only guess the
// cap (prose arrived clamped to a hardcoded 18 lines and snapped shut on
// hydration), and every resize re-derived it from a line-height read back
// out of the stylesheet.
//
// Only from lg up, where the grid really has two columns: in the stacked
// mobile flow the cover is above the prose, and capping to its height there
// would cut the text to whatever the photo's aspect ratio happens to be —
// three lines under a panorama, twenty under a portrait. Every class below
// is `lg:`-prefixed, so the stacked flow opts out of the lot without a
// media query to keep in step with the breakpoint.
export function EventDescription({
  source,
  facets,
  hasCover,
}: {
  source: string
  facets?: Array<MdLinkFacet>
  // Whether there is a cover to cap against — knowable during server
  // render, which is why the cap now costs no client measurement at all.
  // With no cover the first grid row holds nothing but this prose, so
  // taking it out of flow would collapse the row to nothing and hide the
  // description outright.
  hasCover: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  const proseRef = useRef<HTMLDivElement | null>(null)
  const clipped = hasCover && !expanded

  // Whether the clip actually hides anything, which is all that decides
  // whether there is a "Read more" to offer. The one thing still read from
  // the DOM, and it is the prose box asking about its own overflow rather
  // than anything about the image: observing that box covers both ways the
  // answer changes — the column's width, and the cover's height sizing the
  // row — and it reports false in the stacked flow, where the classes below
  // do not apply and nothing is clipped, so a phone needs no matchMedia of
  // its own to withhold the button.
  useEffect(() => {
    const prose = proseRef.current
    if (!clipped || !prose) {
      setOverflowing(false)
      return
    }
    const measure = () =>
      setOverflowing(prose.scrollHeight > prose.clientHeight + 1)
    measure()
    // No feedback loop, though the button this toggles is a flex sibling
    // that shrinks the box being observed: text that overflows the taller
    // box still overflows the shorter one, so the second callback sets the
    // same `true` and React stops there.
    const observer = new ResizeObserver(measure)
    observer.observe(prose)
    return () => observer.disconnect()
  }, [clipped])

  // Markdown renders no container for whitespace-only prose, so a caller
  // can lay it out with a gap and not get an empty row — these wrappers
  // must not break that contract (the route's guard is only truthiness).
  if (!source.trim()) return null

  return (
    <div
      className={cn('flex flex-col gap-2', clipped && 'lg:absolute lg:inset-0')}
    >
      <div
        ref={proseRef}
        className={cn(
          // `min-h-0` because a flex item's floor is its content, which for
          // a long description is the whole of it — without this the box
          // would overrun the cover instead of taking what is left of it.
          clipped && 'lg:min-h-0 lg:flex-1 lg:overflow-hidden',
          // The cut is a pixel height now rather than a line count, so it
          // can land mid-line where -webkit-line-clamp's ellipsis used to
          // sit. A short fade over the last line is what says "this text
          // carries on" in its place, and only where something is really
          // hidden — faded for its own sake, the final line of a
          // description that fits would read as truncated.
          clipped && overflowing && 'lg:mask-b-from-90%',
        )}
      >
        <Markdown source={source} facets={facets} />
      </div>
      {clipped && overflowing ? (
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
