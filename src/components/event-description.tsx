import { useEffect, useRef, useState } from 'react'
import { Markdown } from '#/components/markdown'
import {
  MUTED_LINK_CLASS,
  clipVerdict,
  clipVerdictIsFinal,
  recoverClippedScroll,
} from '#/lib/display'
import { cn } from '#/lib/utils'
import type { DescriptionClip } from '#/lib/display'
import type { MdLinkFacet } from '#/lib/markdown'

// The event page's description, capped to the cover beside it (VEN-1037): longer
// prose stops at the image's bottom edge, and a "Read more" link on that same
// edge expands it.
//
// The cap is CSS, not a measurement (VEN-1046). The prose is taken out of flow —
// `absolute inset-0` inside the stretched grid cell the cover sizes
// (EVENT_DETAIL_PROSE_CELL) — so it contributes no height of its own and the row
// stays exactly as tall as the image. The first pass instead observed the image
// with a ResizeObserver and turned its height into a -webkit-line-clamp count:
// the server could only guess the cap, and every resize re-derived it from a
// line-height read back out of the stylesheet.
//
// Or, with no cover to take a height from, a fixed one (VEN-1065). The row cap is
// the better of the two and stays the default — it cuts on an edge the design
// already draws — but it needs a grid row the cover is reserving, and an event
// with no record image falls back to an artist photo whose dimensions are
// published nowhere. Such a hero is measured on load and promoted then, so what
// the fixed cap really covers is the load itself. A reader sees the same fade and
// the same Read more either way.
//
// Only from lg up, where the grid really has two columns: in the stacked mobile
// flow the cover is above the prose, and capping to its height there would cut
// the text to whatever the photo's aspect ratio happens to be. Every class below
// is `lg:`-prefixed, so the stacked flow opts out of the lot without a media
// query to keep in step with the breakpoint.
//
// The fixed cap keeps that breakpoint deliberately, even though it would work on
// a phone unchanged: taking it off would cap a cover-less event's description on
// a phone while a cover-bearing one beside it ran full length, for a reason
// nothing on screen explains. Capping both on a phone is a decision about the
// design rather than about this bug — tracked as VEN-1070, which is where the
// number for a phone belongs too, since this column is ~267px at the breakpoint
// and ~375px at max width and a phone's full-bleed column is wider than either.
export function EventDescription({
  source,
  facets,
  clip,
  onExpand,
  onMeasured,
}: {
  source: string
  facets?: Array<MdLinkFacet>
  // Which cap is on right now — knowable during server render, which is why it
  // costs no client measurement at all. The route owns it rather than this
  // component, because the rest of the body is laid out around the same answer
  // (eventDetailCells).
  clip: DescriptionClip
  onExpand: () => void
  // What the clip turned out to be hiding, reported the moment it is known. The
  // route needs it too: a cap that hides nothing should not be holding the body in
  // its split shape — see `fits` there.
  onMeasured: (overflowing: boolean) => void
}) {
  // null until something has measured: the server cannot know, and the difference
  // between "does not overflow" and "not yet asked" is what the fade turns on.
  //
  // Tagged with the cap it was measured against, and reset during the render that
  // changes caps rather than in the effect below (VEN-1065): the effect measures
  // after the browser has painted, so a verdict carried across a cap change is a
  // frame of the wrong answer.
  const [measured, setMeasured] = useState<{
    clip: DescriptionClip
    overflowing: boolean | null
  }>({ clip, overflowing: null })
  if (measured.clip !== clip) setMeasured({ clip, overflowing: null })
  const overflowing = measured.clip === clip ? measured.overflowing : null
  const proseRef = useRef<HTMLDivElement | null>(null)
  const clipped = clip !== 'none'

  // Whether the clip actually hides anything, which is all that decides whether
  // there is a "Read more" to offer. The one thing still read from the DOM, and it
  // asks about this box rather than anything about the image.
  //
  // Two elements observed and a font promise awaited, because the answer moves for
  // unrelated reasons. Under the row cap the prose is pinned by the absolute
  // parent, so its content can change height without the box moving — which is why
  // the child is observed and not just the box. And the webfont swapping in under
  // `font-display: swap` reflows that content inside a box of exactly the same
  // size, which a resize observer on either element can miss entirely, so that one
  // is waited on by name and until it lands no measurement may switch the cap off
  // (clipVerdictIsFinal).
  //
  // Keyed on `clip` and not merely on whether there is one, because the two caps
  // are different heights: a measured cover that fails to load steps down to an
  // artist image, which swaps the row cap for the fixed one without ever passing
  // through "uncapped".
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
    // Whether the face the reader will actually get is the one being measured.
    // Only the verdict that latches the cap off waits for it.
    let fontsReady = false
    const measure = () => {
      const verdict = clipVerdict({
        overflowY: getComputedStyle(prose).overflowY,
        scrollHeight: prose.scrollHeight,
        clientHeight: prose.clientHeight,
      })
      // Stamped with the cap it was taken against, which is this effect's own
      // `clip`: a verdict that outlives the cap it describes is what the
      // render-phase reset above guards against.
      //
      // Same object back where the answer has not moved: React's bail-out is
      // `Object.is`, and a fresh record of an unchanged verdict would re-render on
      // every observer callback.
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
    // No feedback loop, though the button this toggles is a flex sibling that
    // shrinks the box being observed: text that overflows the taller box still
    // overflows the shorter one, so the second callback sets the same `true`.
    const observer = new ResizeObserver(measure)
    observer.observe(prose)
    if (prose.firstElementChild) observer.observe(prose.firstElementChild)
    // And once more when the real faces are in, which the observers above cannot
    // be relied on to notice: the swap can reflow the prose inside a box held at
    // exactly the same size, resizing neither element.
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

  // Anything that scrolls the clipped box away from its own top — tabbing to a
  // markdown link below the cut, find-in-page landing on hidden text — is a scroll
  // a reader cannot undo, because `overflow: hidden` takes the scrollbar away but
  // not the scrollport. Expanding is what puts whatever was scrolled to on screen.
  //
  // On the scroll event rather than on focus, which is only one of the triggers:
  // find-in-page scrolls the same box and dispatches no focus at all. No loop —
  // the recovery scrolls to a top the box is already at the second time round.
  const onClipScrolled = () => {
    const prose = proseRef.current
    if (prose && recoverClippedScroll(prose)) onExpand()
  }

  // Markdown renders no container for whitespace-only prose, so a caller can lay
  // it out with a gap and not get an empty row; these wrappers must not break that.
  if (!source.trim()) return null

  return (
    <div
      className={cn(
        'flex flex-col gap-2',
        // Out of flow only under the row cap, where the point is that the prose
        // must not grow the row the cover sized. The fixed cap's height is its own,
        // so it stays in the column's flow with the lineup under it.
        clip === 'cover' && 'lg:absolute lg:inset-0',
      )}
    >
      <div
        ref={proseRef}
        onScroll={clipped ? onClipScrolled : undefined}
        className={cn(
          // `min-h-0` because a flex item's floor is its content, which for a long
          // description is the whole of it — without this the box would overrun the
          // cover instead of taking what is left of it.
          clip === 'cover' && 'lg:min-h-0 lg:flex-1 lg:overflow-hidden',
          // The fixed cap, for prose with no cover to take a height from
          // (VEN-1065). A max-height and not a `-webkit-line-clamp`: the cut is the
          // same kind as the row cap's, so it carries the same fade and there is no
          // second truncation mechanism on the page.
          //
          // 32rem is about nineteen lines at the prose's leading, inside the range
          // the row cap spans in this column — about sixteen lines under a 3:2 cover
          // at the breakpoint, thirty-three under a portrait poster.
          clip === 'height' && 'lg:max-h-[32rem] lg:overflow-hidden',
          // And no cap at all where there can be no Read more to lift it.
          // `overflow: hidden` takes the scrollbar away without taking the
          // scrollport, so the hidden prose is reachable only by a script that
          // scrolls it back and expands (onClipScrolled) — with scripting off, a
          // 5,000-character programme would end mid-sentence with no way past it.
          //
          // `(scripting: none)` is the honest half of the problem: it says nothing
          // about a reader whose JS failed, and the row cap has the same gap, which
          // cannot be closed the same way because its prose is out of flow. Both
          // belong to VEN-1070 with the phone question.
          clip === 'height' &&
            'noscript:lg:max-h-none noscript:lg:overflow-visible noscript:lg:[mask-image:none]',
          // The cut is a pixel height now rather than a line count, so it can land
          // mid-line where -webkit-line-clamp's ellipsis used to sit; the fade over
          // the foot of the box says "this text carries on" in its place.
          //
          // Up until something has measured, not once it has said no: the cue has
          // to ship in the server's own frame, as the clamp's ellipsis did, or a
          // description truncated before hydration gives no sign it was cut — while
          // a description that ends inside the gradient without overflowing would
          // have its last lines faded out with no Read more to bring them back.
          //
          // A length and not a percentage: under the row cap this box is as tall as
          // the cover, so a tenth of it is two lines under a 16:9 photo and five
          // under a portrait poster. 4rem is the last two lines and a half whatever
          // the cap — floored by a share of the box all the same, because a length
          // alone runs the other way over a short row and would fade nearly the
          // whole passage.
          //
          // Raising FLATTEST_CAPPING_COVER to 2:1 does not retire that floor: the
          // cap is decided from the record's declared aspectRatio, which toDimension
          // takes at its word, while the row is sized by the blob — the UA's
          // `aspect-ratio: auto <w>/<h>` lets the natural ratio win once the bytes
          // arrive, so a record declaring 1200×600 over a 1200×60 strip passes the
          // floor and then renders a ~33px row.
          clip === 'cover' &&
            overflowing !== false &&
            'lg:mask-b-from-[calc(100%-min(4rem,33%))]',
          // The same cue under the fixed cap, but measured from the cap rather
          // than from the box, because the two boxes are not the same shape. The row
          // cap's is exactly cap-height whatever it holds (`flex-1` inside the
          // stretched cell); this one is a *max*-height, so prose shorter than 32rem
          // leaves the box shorter and `100%-4rem` would fade the last lines of a
          // description that is not cut at all.
          //
          // Absolute offsets make the gradient describe the cap instead: opaque to
          // 28rem, transparent by 32rem, so a box the content keeps under 28rem
          // never reaches the ramp and one the cap has bound fades its last 4rem.
          //
          // Not a complete answer, and it cannot be one: CSS has no way to ask
          // whether a box is clipping, so prose landing between 28rem and 32rem is
          // partly faded without being cut, until a measurement says it fits.
          // Closing it the other way would trade this for a description cut dead
          // with no cue at all in the server's frame.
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
          Read more
        </button>
      ) : null}
    </div>
  )
}
