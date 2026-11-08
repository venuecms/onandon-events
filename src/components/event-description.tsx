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
// Or, with no cover to take a height from, to a fixed one (VEN-1065). The
// row cap is the better of the two and stays the default — it cuts the
// prose on an edge the design already draws — but it is the height of a
// grid row the cover has to be reserving, and an event whose record carries
// no image falls back to an artist photo whose dimensions are published
// nowhere. Such a hero is measured on load and promoted to the row cap
// then, so what the fixed cap really covers is the load itself, plus the
// covers no measurement can rescue (see descriptionClip). What a reader
// sees is the same either way: the same fade over the foot of the passage,
// the same Read more under it.
//
// Only from lg up, where the grid really has two columns: in the stacked
// mobile flow the cover is above the prose, and capping to its height there
// would cut the text to whatever the photo's aspect ratio happens to be —
// three lines under a panorama, twenty under a portrait. Every class below
// is `lg:`-prefixed, so the stacked flow opts out of the lot without a
// media query to keep in step with the breakpoint.
//
// The fixed cap keeps that breakpoint even though, unlike the row cap, it
// has no need of the two-column grid and would work on a phone unchanged.
// Deliberately, and not because the gate came free with the file: taking it
// off would cap a cover-less event's description on a phone and leave a
// cover-bearing one beside it running full length, since the row cap can
// never apply there — one page truncated and the next not, for a reason
// nothing on screen explains. Capping *both* on a phone is the coherent
// alternative, but it is a change to every event page on the viewport most
// of the traffic uses, which is a decision about the design rather than
// about this bug (VEN-1065 was reported against the desktop body). Tracked
// as VEN-1070, which is where the number for a phone belongs too: this
// column is ~267px at the breakpoint and ~375px at the container's max
// width, so the same 32rem is fewer lines the wider the window — and a
// phone's full-bleed column is wider than either.
export function EventDescription({
  source,
  facets,
  clip,
  onExpand,
  onMeasured,
}: {
  source: string
  facets?: Array<MdLinkFacet>
  // Which cap is on right now — knowable during server render, which is why
  // it costs no client measurement at all. The route owns it rather than
  // this component, because the rest of the body is laid out around the
  // same answer: the facts sit under the cover or beside the prose
  // depending on it (eventDetailCells), and it folds together which cap the
  // cover can carry with whether the reader has pressed Read more.
  clip: DescriptionClip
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
  //
  // Tagged with the cap it was measured against, and reset during the
  // render that changes caps rather than in the effect below (VEN-1065).
  // The effect measures after the browser has already painted, so a verdict
  // carried across a cap change is a frame of the wrong answer: a fallback
  // promoted to a tall portrait row would paint the fade and a "Read more"
  // over prose that the new cap does not cut. "Not yet asked" is the honest
  // state for that frame, and it is the one the server ships in.
  const [measured, setMeasured] = useState<{
    clip: DescriptionClip
    overflowing: boolean | null
  }>({ clip, overflowing: null })
  if (measured.clip !== clip) setMeasured({ clip, overflowing: null })
  const overflowing = measured.clip === clip ? measured.overflowing : null
  const proseRef = useRef<HTMLDivElement | null>(null)
  const clipped = clip !== 'none'

  // Whether the clip actually hides anything, which is all that decides
  // whether there is a "Read more" to offer. The one thing still read from
  // the DOM, and it asks about this box rather than anything about the
  // image.
  //
  // Two elements observed and a font promise awaited, because the answer
  // moves for unrelated reasons. The box itself changes with the column's
  // width and, under the row cap, with the cover's height sizing the row.
  // Under the row cap its content can also change height without the box
  // moving at all, because the prose is pinned by the absolute parent —
  // which is why the child is observed and not just the box. And the webfont
  // swapping in under `font-display: swap` reflows that content inside a box
  // of exactly the same size, which a resize observer on either element can
  // miss entirely — so that one is waited on by name, and until it lands no
  // measurement may switch the cap off (clipVerdictIsFinal). Both hazards
  // belong to the row cap: the fixed cap's box grows with its content until
  // the cap binds, so the box itself resizes. They are still run for it,
  // because an observer that fires where nothing moved costs a measurement
  // and a second branch here would cost the guarantee.
  //
  // Keyed on `clip` and not merely on whether there is one, because the two
  // caps are different heights: a measured cover that fails to load steps
  // down to an artist image, which takes the row cap away and puts the
  // fixed one in its place without ever passing through "uncapped".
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
      // Stamped with the cap it was taken against, which is this effect's
      // own `clip`: a verdict that outlives the cap it describes is what
      // the render-phase reset above is guarding against.
      //
      // Same object back where the answer has not moved, because the state
      // is one: React's bail-out is `Object.is`, and a fresh record of an
      // unchanged verdict would re-render on every observer callback — most
      // of which fire for a reflow that changed nothing.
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
    // No feedback loop, though the button this toggles is a flex sibling
    // that shrinks the box being observed: text that overflows the taller
    // box still overflows the shorter one, so the second callback sets the
    // same `true` and React stops there. The content element's own height
    // is its natural one, which the button never changes.
    const observer = new ResizeObserver(measure)
    observer.observe(prose)
    if (prose.firstElementChild) observer.observe(prose.firstElementChild)
    // And once more when the real faces are in, which the observers above
    // cannot be relied on to notice: under the row cap the swap reflows the
    // prose inside a box the absolute parent holds at exactly the same size,
    // and a face that happens to reflow to the same content height resizes
    // neither element. The fixed cap has the same blind spot once the cap
    // has bound, where the box is pinned at 32rem however the prose reflows
    // inside it — which is every case this measurement is about.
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
      className={cn(
        'flex flex-col gap-2',
        // Out of flow only under the row cap, where the point is that the
        // prose must not grow the row the cover sized. The fixed cap needs
        // none of that: its height is its own, so it can stay in the
        // column's flow with the lineup under it, and the body keeps its
        // plain two-column shape (eventDetailCells is passed the row cap
        // alone for the same reason).
        clip === 'cover' && 'lg:absolute lg:inset-0',
      )}
    >
      <div
        ref={proseRef}
        onScroll={clipped ? onClipScrolled : undefined}
        className={cn(
          // `min-h-0` because a flex item's floor is its content, which for
          // a long description is the whole of it — without this the box
          // would overrun the cover instead of taking what is left of it.
          //
          clip === 'cover' && 'lg:min-h-0 lg:flex-1 lg:overflow-hidden',
          // The fixed cap, for prose with no cover to take a height from
          // (VEN-1065). A max-height and not a `-webkit-line-clamp`: the
          // cut is the same kind of cut as the row cap's, so it carries the
          // same fade below and there is no second truncation mechanism on
          // the page — which is what put the clamp's hardcoded 18 lines
          // here in the first place.
          //
          // 32rem is about nineteen lines at the prose's leading, which
          // sits inside the range the row cap spans in the same column: at
          // the breakpoint a 3:2 landscape cover caps at about sixteen
          // lines and a portrait poster at thirty-three, and both grow with
          // the window. Enough that a short programme is never cut (those
          // measure out as `fits` and lose the cap altogether), and little
          // enough that the cut reads as one.
          clip === 'height' && 'lg:max-h-[32rem] lg:overflow-hidden',
          // And no cap at all where there can be no Read more to lift it.
          // `overflow: hidden` takes the scrollbar away without taking the
          // scrollport, so the hidden prose is reachable only by a script
          // that scrolls it back and expands (onClipScrolled) — with
          // scripting off, a 5,000-character programme would simply end
          // mid-sentence with no way past it. A truncation a reader can
          // undo is a cap; one they cannot is lost text, so this lifts the
          // three declarations that make it: the height, the clip, and the
          // fade below.
          //
          // `(scripting: none)` is the honest half of the problem — it says
          // nothing about a reader whose JS failed rather than being
          // switched off, and the row cap has the same gap, which cannot be
          // closed the same way because its prose is positioned out of flow
          // and would need that unwound too. Both belong to VEN-1070 with
          // the phone question.
          clip === 'height' &&
            'noscript:lg:max-h-none noscript:lg:overflow-visible noscript:lg:[mask-image:none]',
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
          // A length and not a percentage: under the row cap this box is as
          // tall as the cover, so a tenth of it is two lines under a 16:9
          // photo and five under a portrait poster — the cue would eat more
          // prose the taller the image happened to be. 4rem is the last two
          // lines and a half at the prose's leading, whatever the cap.
          //
          // Floored by a share of the box all the same, because a length
          // alone runs the other way over a short row: 4rem of a box that
          // is barely more than that fades nearly the whole passage, which
          // reads as "this text is fading out" rather than "it carries on".
          // Under a third of the box, the cue shrinks with it instead; past
          // 12rem of prose the length is the smaller of the two and nothing
          // above changes.
          //
          // VEN-1065 raising FLATTEST_CAPPING_COVER to 2:1 does *not* retire
          // this, though it bounds the honest case to ~335px where 4rem is
          // an eighth. The cap is decided from the record's declared
          // aspectRatio, which toDimension takes at its word, while the row
          // is sized by the blob: the UA's rule for `img[width][height]` is
          // `aspect-ratio: auto <w>/<h>`, and `auto` means the natural ratio
          // wins once the bytes arrive. So a record declaring 1200×600 over
          // a 1200×60 strip passes the floor and then renders a ~33px row —
          // a box the length alone would fade whole.
          clip === 'cover' &&
            overflowing !== false &&
            'lg:mask-b-from-[calc(100%-min(4rem,33%))]',
          // The same cue under the fixed cap, but measured from the cap
          // rather than from the box — because the two boxes are not the
          // same shape. The row cap's is exactly cap-height whatever it
          // holds (`flex-1` inside the stretched cell), so a percentage
          // off its foot always lands on the cut. This one is a
          // *max*-height: prose shorter than 32rem leaves the box shorter
          // too, and `100%-4rem` would then fade the last lines of a
          // description that is not cut at all — lines no Read more would
          // ever bring back, since there is nothing hidden to expand.
          //
          // Absolute offsets make the gradient describe the cap instead.
          // Opaque to 28rem, transparent by 32rem: a box the content keeps
          // under 28rem never reaches the ramp and renders untouched, and
          // one the cap has bound is exactly 32rem, where the ramp is its
          // last 4rem — the same two and a half lines the row cap fades.
          //
          // Not a complete answer, and it cannot be one: CSS has no way to
          // ask whether a box is clipping, so prose that lands *inside* the
          // ramp — between 28rem and 32rem, about two and a half lines'
          // worth — is partly faded without being cut. It is the residue of
          // the bug rather than the bug: the percentage ramp faded the foot
          // of every fitting description, this one only that band, and only
          // until a measurement says it fits (the gate below) or a reader
          // without JS reads the last line at reduced contrast. Closing it
          // the other way — waiting for the measurement before fading at
          // all — would trade this for a description that is cut dead with
          // no cue at all in the server's frame, which is the one thing the
          // clamp's ellipsis always got right.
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
