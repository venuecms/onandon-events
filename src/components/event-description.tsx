import { useEffect, useRef, useState } from 'react'
import { Markdown } from '#/components/markdown'
import {
  MUTED_LINK_CLASS,
  clipVerdict,
  clipVerdictIsFinal,
  recoverClippedScroll,
} from '#/lib/display'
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
  clipped,
  onExpand,
  onMeasured,
}: {
  source: string
  facets?: Array<MdLinkFacet>
  // Whether the cap is on right now — knowable during server render, which
  // is why it costs no client measurement at all. The route owns it rather
  // than this component, because the rest of the body is laid out around
  // the same answer: the facts sit under the cover or beside the prose
  // depending on it (eventDetailCells), and it folds together "is there a
  // cover that reserves its height" (coverCanCap) with "has the reader
  // pressed Read more".
  clipped: boolean
  onExpand: () => void
  // What the clip turned out to be hiding, reported the moment it is
  // known. The route needs it as much as this component does: a cap that
  // hides nothing should not be holding the body in its split shape, where
  // the lineup is pinned below the cover's row — see `fits` there.
  onMeasured: (overflowing: boolean) => void
}) {
  // null until something has measured: the server cannot know, and the
  // difference between "does not overflow" and "not yet asked" is what the
  // fade below turns on.
  const [overflowing, setOverflowing] = useState<boolean | null>(null)
  const proseRef = useRef<HTMLDivElement | null>(null)

  // Whether the clip actually hides anything, which is all that decides
  // whether there is a "Read more" to offer. The one thing still read from
  // the DOM, and it asks about this box rather than anything about the
  // image.
  //
  // Two elements observed and a font promise awaited, because the answer
  // moves for unrelated reasons. The box itself changes with the column's
  // width and with the cover's height sizing the row. Its content changes
  // height without the box moving at all, because the prose is pinned by the
  // absolute parent. And the webfont swapping in under `font-display: swap`
  // reflows that content inside a box of exactly the same size, which a
  // resize observer on either element can miss entirely — so that one is
  // waited on by name, and until it lands no measurement may switch the cap
  // off (clipVerdictIsFinal).
  useEffect(() => {
    const prose = proseRef.current
    if (!clipped || !prose) {
      setOverflowing(null)
      return
    }
    // Whether the face the reader will actually get is the one being
    // measured. Only the verdict that latches the cap off waits for it —
    // see clipVerdictIsFinal.
    let fontsReady = false
    const measure = () => {
      const verdict = clipVerdict({
        overflowY: getComputedStyle(prose).overflowY,
        scrollHeight: prose.scrollHeight,
        clientHeight: prose.clientHeight,
      })
      setOverflowing(verdict)
      if (verdict !== null && clipVerdictIsFinal(verdict, fontsReady)) {
        onMeasured(verdict)
      }
    }
    measure()
    // No feedback loop, though the button this toggles is a flex sibling
    // that shrinks the box being observed: text that overflows the taller
    // box still overflows the shorter one, so the second callback sets the
    // same `true` and React stops there. The content element's own height
    // is its natural one, which the button never changes.
    const observer = new ResizeObserver(measure)
    observer.observe(prose)
    if (prose.firstElementChild) observer.observe(prose.firstElementChild)
    // And once more when the real faces are in, which the observers above
    // cannot be relied on to notice: the swap reflows the prose inside a box
    // the absolute parent holds at exactly the same size, and a face that
    // happens to reflow to the same content height resizes neither element.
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
  }, [clipped, onMeasured])

  // Anything that scrolls the clipped box away from its own top — tabbing to
  // a markdown link below the cut, find-in-page landing on hidden text — is
  // a scroll a reader cannot undo, because `overflow: hidden` takes the
  // scrollbar away but not the scrollport. recoverClippedScroll puts it
  // back, and expanding is what puts whatever was scrolled to on screen.
  //
  // On the scroll event rather than on focus, which is only one of the
  // triggers: find-in-page scrolls the same box and dispatches no focus at
  // all. No loop — the recovery scrolls the box to a top it is already at
  // the second time round, and the helper answers false there. Nor can it
  // fire on a reader's own scrolling, which a hidden box does not allow.
  const onClipScrolled = () => {
    const prose = proseRef.current
    if (prose && recoverClippedScroll(prose)) onExpand()
  }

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
        onScroll={clipped ? onClipScrolled : undefined}
        className={cn(
          // `min-h-0` because a flex item's floor is its content, which for
          // a long description is the whole of it — without this the box
          // would overrun the cover instead of taking what is left of it.
          //
          clipped && 'lg:min-h-0 lg:flex-1 lg:overflow-hidden',
          // The cut is a pixel height now rather than a line count, so it
          // can land mid-line where -webkit-line-clamp's ellipsis used to
          // sit; the fade over the foot of the box is what says "this text
          // carries on" in its place.
          //
          // Up until something has measured, not once it has said no: the
          // cue has to ship in the server's own frame, as the clamp's
          // ellipsis did, or a description truncated before hydration (or
          // with no JS at all) gives no sign that it was cut — but a
          // description that ends inside the gradient without overflowing
          // would otherwise have its last line or two faded out with no
          // Read more to bring them back, which is worse than no cue.
          //
          // A length and not a percentage: this box is as tall as the cover,
          // so a tenth of it is two lines under a 16:9 photo and five under
          // a portrait poster — the cue would eat more prose the taller the
          // image happened to be. 4rem is the last two lines and a half at
          // the prose's leading, whatever the cover.
          //
          // Floored by a share of the box all the same, because a length
          // alone runs the other way at the bottom of the range: the
          // flattest cover coverCanCap admits leaves about four lines here,
          // and a fixed 4rem of that is all but one of them — a cue over
          // nearly the whole passage, which reads as "this text is fading
          // out" rather than "it carries on". Under a third of the box, the
          // cue shrinks with it instead; past 12rem of prose the length is
          // the smaller of the two and nothing below changes.
          clipped &&
            overflowing !== false &&
            'lg:mask-b-from-[calc(100%-min(4rem,33%))]',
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
          Read more
        </button>
      ) : null}
    </div>
  )
}
