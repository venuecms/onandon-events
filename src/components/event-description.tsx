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

// The description, capped to the cover beside it, with a "Read more" on the
// image's bottom edge.
// The cap is CSS, not a measurement: the prose is out of flow in the stretched
// cell the cover sizes, so it adds no height and the row stays as tall as the
// image. With no cover to take a height from, a fixed cap instead.
// Only from lg up, where the grid has two columns: in the stacked mobile flow the
// cover is above the prose, so capping to its height would cut the text to the
// photo's aspect ratio. Every class below is `lg:`-prefixed, so the stacked flow
// opts out without a media query to keep in step (the phone case is VEN-1070).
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
  // costs no client measurement. The route owns it, because the rest of the body is
  // laid out around the same answer.
  clip: DescriptionClip
  onExpand: () => void
  // What the clip turned out to be hiding, reported the moment it is known: a cap
  // that hides nothing should not hold the body in its split shape.
  onMeasured: (overflowing: boolean) => void
}) {
  // null until something has measured: the server cannot know, and the difference
  // between "does not overflow" and "not yet asked" is what the fade turns on.
  // Tagged with the cap it was measured against, and reset during the render that
  // changes caps rather than in the effect below: the effect measures after paint,
  // so a verdict carried across a cap change is a frame of the wrong answer.
  const [measured, setMeasured] = useState<{
    clip: DescriptionClip
    overflowing: boolean | null
  }>({ clip, overflowing: null })
  if (measured.clip !== clip) setMeasured({ clip, overflowing: null })
  const overflowing = measured.clip === clip ? measured.overflowing : null
  const t = useTranslate()
  const proseRef = useRef<HTMLDivElement | null>(null)
  const clipped = clip !== 'none'

  // Whether the clip actually hides anything, which is all that decides whether
  // there is a "Read more". The one thing still read from the DOM.
  // Two elements observed and a font promise awaited, because the answer moves for
  // unrelated reasons: under the row cap the prose is pinned by the absolute
  // parent, so its content can change height without the box moving, and a webfont
  // swap reflows that content inside a box of exactly the same size.
  // Keyed on `clip` and not merely on whether there is one, because the two caps
  // are different heights: a measured cover that fails to load steps down to an
  // artist image, swapping the row cap for the fixed one without passing through
  // "uncapped".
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
    // Whether the face the reader will actually get is the one being measured. Only
    // the verdict that latches the cap off waits for it.
    let fontsReady = false
    const measure = () => {
      const verdict = clipVerdict({
        overflowY: getComputedStyle(prose).overflowY,
        scrollHeight: prose.scrollHeight,
        clientHeight: prose.clientHeight,
      })
      // Stamped with the cap it was taken against: a verdict that outlives the cap it
      // describes is what the render-phase reset above guards against.
      // Same object back where the answer has not moved: React's bail-out is
      // `Object.is`, and a fresh record would re-render on every observer callback.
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
    // No feedback loop, though the button this toggles shrinks the box being
    // observed: text that overflows the taller box still overflows the shorter one.
    const observer = new ResizeObserver(measure)
    observer.observe(prose)
    if (prose.firstElementChild) observer.observe(prose.firstElementChild)
    // And once more when the real faces are in, which the observers cannot be relied
    // on to notice: the swap can reflow the prose inside a box held at the same size.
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

  // Anything that scrolls the clipped box away from its own top is a scroll a
  // reader cannot undo, because `overflow: hidden` takes the scrollbar away but not
  // the scrollport. Expanding puts whatever was scrolled to on screen.
  // On the scroll event rather than on focus, which is only one of the triggers:
  // find-in-page scrolls the same box and dispatches no focus at all. No loop — the
  // recovery scrolls to a top the box is already at the second time round.
  const onClipScrolled = () => {
    const prose = proseRef.current
    if (prose && recoverClippedScroll(prose)) onExpand()
  }

  // Markdown renders no container for whitespace-only prose, so a caller can lay it
  // out with a gap and not get an empty row; these wrappers must not break that.
  if (!source.trim()) return null

  return (
    <div
      className={cn(
        'flex flex-col gap-2',
        // Out of flow only under the row cap, where the point is that the prose must not
        // grow the row the cover sized. The fixed cap's height is its own.
        clip === 'cover' && 'lg:absolute lg:inset-0',
      )}
    >
      <div
        ref={proseRef}
        onScroll={clipped ? onClipScrolled : undefined}
        className={cn(
          // `min-h-0` because a flex item's floor is its content, which for a long
          // description is the whole of it — without this the box would overrun the cover.
          clip === 'cover' && 'lg:min-h-0 lg:flex-1 lg:overflow-hidden',
          // The fixed cap, for prose with no cover to take a height from. A max-height and
          // not a `-webkit-line-clamp`: the cut is the same kind as the row cap's, so it
          // carries the same fade and there is no second truncation mechanism on the page.
          // 32rem is about nineteen lines at the prose's leading, inside the range the row
          // cap spans in this column.
          clip === 'height' && 'lg:max-h-[32rem] lg:overflow-hidden',
          // And no cap at all where there can be no Read more to lift it: the hidden prose
          // is reachable only by a script that scrolls it back and expands, so with
          // scripting off a 5,000-character programme would end mid-sentence.
          // `(scripting: none)` is the honest half of the problem: it says nothing about a
          // reader whose JS failed, and the row cap has the same gap — which cannot be
          // closed the same way, because its prose is out of flow (VEN-1070).
          clip === 'height' &&
            'noscript:lg:max-h-none noscript:lg:overflow-visible noscript:lg:[mask-image:none]',
          // The cut is a pixel height rather than a line count, so it can land mid-line
          // where -webkit-line-clamp's ellipsis used to sit; the fade says "this text
          // carries on" in its place.
          // Up until something has measured, not once it has said no: the cue has to ship
          // in the server's own frame, or a description truncated before hydration gives no
          // sign it was cut.
          // A length and not a percentage: under the row cap this box is as tall as the
          // cover, so a tenth of it is two lines under a 16:9 photo and five under a
          // portrait poster. 4rem is the last two lines and a half whatever the cap, still
          // floored by a share of the box, which a length alone would over-fade.
          // Raising FLATTEST_CAPPING_COVER to 2:1 does not retire that floor: the cap is
          // decided from the record's declared aspectRatio, while the row is sized by the
          // blob — so a record declaring 1200×600 over a 1200×60 strip passes the floor and
          // then renders a ~33px row.
          clip === 'cover' &&
            overflowing !== false &&
            'lg:mask-b-from-[calc(100%-min(4rem,33%))]',
          // The same cue under the fixed cap, but measured from the cap rather than the
          // box: the row cap's box is exactly cap-height whatever it holds, where this one
          // is a *max*-height, so `100%-4rem` would fade the last lines of a description
          // that is not cut at all.
          // Absolute offsets make the gradient describe the cap instead: opaque to 28rem,
          // transparent by 32rem.
          // Not a complete answer, and it cannot be one: CSS has no way to ask whether a
          // box is clipping, so prose landing between 28rem and 32rem is partly faded
          // without being cut, until a measurement says it fits.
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
