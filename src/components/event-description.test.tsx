import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { SRC, classNameOf, eachNode, parse } from '#/test/source-scan'
import { EventDescription } from './event-description'
import type { Element } from '#/test/source-scan'

// Rendered statically, like the skeletons: the cap is CSS now (VEN-1046), so
// the server-rendered markup is the whole mechanism rather than a guess the
// client replaces — what these tests pin down is that the clip arrives with
// the first paint and that it is scoped to the two-column breakpoint. The one
// thing left behind a browser is whether the clip hides anything, which is
// what decides the Read more, and ResizeObserver only exists in one.

const SOURCE = parse(join(SRC, 'components', 'event-description.tsx'))

function elementsOf(source: ts.SourceFile): Element[] {
  const out: Element[] = []
  eachNode(source, (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      out.push(node)
    }
  })
  return out
}

function attributeNames(element: Element): string[] {
  return element.attributes.properties
    .filter(ts.isJsxAttribute)
    .map((attribute) => attribute.name.getText())
}

describe('EventDescription', () => {
  it('ships the truncation cue with the clip, not behind a measurement', () => {
    // The clamp's ellipsis was always in the server's own frame. The fade
    // that replaces it has to be too, or a description truncated before
    // hydration (or with JS off) carries no sign that it was cut. Once a
    // measurement says the prose fits, the fade comes off — see the
    // overflow effect, which is the only thing that can tell.
    const html = renderToStaticMarkup(
      <EventDescription
        source="Some prose."
        clip="cover"
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
    // The `min` is the cue's floor against a short box, not decoration. It
    // survives VEN-1065's higher coverCanCap floor because the cap is
    // decided from a *declared* aspectRatio while the row is sized by the
    // blob, so a record that declares 1200x600 over a 1200x60 strip still
    // renders a box a bare 4rem would fade whole.
    expect(html).toContain('lg:mask-b-from-[calc(100%-min(4rem,33%))]')
    expect(
      renderToStaticMarkup(
        <EventDescription
          source="Some prose."
          clip="none"
          onExpand={() => {}}
          onMeasured={() => {}}
        />,
      ),
    ).not.toContain('mask-b-from')
  })

  it('clips to the cover from lg up, where the cover is beside the prose', () => {
    const html = renderToStaticMarkup(
      <EventDescription
        source="Some prose."
        clip="cover"
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
    // Out of flow against the stretched cell, so the prose cannot grow the
    // grid row the cover sizes — the cap itself (EVENT_DETAIL_PROSE_CELL).
    expect(html).toContain('lg:absolute')
    expect(html).toContain('lg:inset-0')
    // And inside it, the prose takes what is left after the Read more and
    // clips: min-h-0 because a flex item's floor is otherwise its content,
    // which for a long description is the whole of it.
    expect(html).toContain('lg:min-h-0')
    expect(html).toContain('lg:flex-1')
    expect(html).toContain('lg:overflow-hidden')
    // Every one of them `lg:`-prefixed: a phone stacks the cover above the
    // prose, where capping to the image would cut the text to the photo's
    // aspect ratio. No unprefixed clip can leak into that flow.
    expect(html).not.toMatch(/class="[^"]*(?<![:\w-])absolute/)
    expect(html).not.toMatch(/class="[^"]*(?<![:\w-])overflow-hidden/)
  })

  it('no longer ships a line clamp, measured or guessed', () => {
    // The first pass arrived clamped to a hardcoded 18 lines and snapped to
    // the measured count on hydration. The cover's height is the cap now, so
    // there is no count for the server to be wrong about.
    const html = renderToStaticMarkup(
      <EventDescription
        source="Some prose."
        clip="cover"
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
    expect(html).not.toContain('-webkit-line-clamp')
    expect(html).not.toContain('style=')
  })

  it('caps to a fixed height where no cover can carry the row cap', () => {
    // VEN-1065: an event with no image on its record falls back to an
    // artist photo for its hero, which declares no dimensions and so
    // reserves no row height. That used to mean no clip at all over a
    // 5,000-character programme; it now gets a height of its own.
    const html = renderToStaticMarkup(
      <EventDescription
        source="Some prose."
        clip="height"
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
    expect(html).toContain('lg:max-h-[32rem]')
    expect(html).toContain('lg:overflow-hidden')
    // And in flow, unlike the row cap: its height is its own, so nothing
    // has to be taken out of flow to stop it growing a row, and the lineup
    // stays directly under it in the same stacked cell.
    expect(html).not.toContain('lg:absolute')
    expect(html).not.toContain('lg:inset-0')
    // Still only from lg up, so a phone keeps the one flow it had.
    expect(html).not.toMatch(/class="[^"]*(?<![:\w-])max-h-/)
    expect(html).not.toMatch(/class="[^"]*(?<![:\w-])overflow-hidden/)
  })

  it('measures the fixed cap’s fade from the cap, not from the box', () => {
    // The row cap's box is exactly cap-height whatever it holds, so a
    // percentage off its foot always lands on the cut. This one is a
    // *max*-height, so a description shorter than the cap leaves a shorter
    // box — and `100%-4rem` would fade the last lines of prose that is not
    // cut at all, with no Read more to bring them back.
    //
    // Absolute offsets describe the cap instead: content that never reaches
    // 28rem never reaches the ramp.
    const html = renderToStaticMarkup(
      <EventDescription
        source="Some prose."
        clip="height"
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
    expect(html).toContain('lg:mask-b-from-[28rem]')
    expect(html).toContain('lg:mask-b-to-[32rem]')
    expect(html).not.toContain('mask-b-from-[calc(')
    // The three lengths are one decision: the ramp has to end exactly where
    // the cap cuts, or the fade lands above the cut (or never arrives).
    const cap = /lg:max-h-\[(\d+)rem\]/.exec(html)?.[1]
    const to = /lg:mask-b-to-\[(\d+)rem\]/.exec(html)?.[1]
    const from = /lg:mask-b-from-\[(\d+)rem\]/.exec(html)?.[1]
    expect(cap).toBeDefined()
    expect(to).toBe(cap)
    // And it is the row cap's own 4rem of ramp — the last two and a half
    // lines at the prose's leading, so the two caps fade identically.
    expect(Number(to) - Number(from)).toBe(4)
  })

  it('measures the row cap’s fade off the box, which is cap-height', () => {
    // The two caps need different gradients for the same 4rem of ramp. The
    // row cap's box is exactly as tall as the cover (`flex-1` inside the
    // stretched cell), so a percentage off its foot always lands on the
    // cut and one offset does the job. The fixed cap's is a *max*-height,
    // which is why the test above needs two.
    const html = renderToStaticMarkup(
      <EventDescription
        source="Some prose."
        clip="cover"
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
    expect(html).toContain('lg:mask-b-from-[calc(100%-min(4rem,33%))]')
    expect(html).not.toContain('mask-b-to')
  })

  it('lifts the fixed cap where there can be no Read more', () => {
    // `overflow: hidden` takes the scrollbar away without taking the
    // scrollport, so the hidden prose is reachable only by a script that
    // scrolls it back and expands. With scripting off, a cap is lost text
    // rather than a cap — so all three declarations that make it come off,
    // the height, the clip and the fade.
    const html = renderToStaticMarkup(
      <EventDescription
        source="Some prose."
        clip="height"
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
    for (const lifted of [
      'noscript:lg:max-h-none',
      'noscript:lg:overflow-visible',
      'noscript:lg:[mask-image:none]',
    ]) {
      expect(html).toContain(lifted)
    }
  })

  it('runs free with nothing left to cap', () => {
    // Expanded, or measured to hide nothing — the two ways out of either
    // cap (descriptionClip).
    const html = renderToStaticMarkup(
      <EventDescription
        source="Some prose."
        clip="none"
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
    expect(html).toContain('Some prose.')
    expect(html).not.toContain('lg:absolute')
    expect(html).not.toContain('lg:overflow-hidden')
    expect(html).not.toContain('max-h-')
  })

  it('offers no Read more until something has measured an overflow', () => {
    // The button is the one part that waits for the client: a server render
    // cannot know whether the clip hides anything, and a Read more that
    // expands nothing is worse than none. True of both caps — neither can
    // be measured server-side.
    for (const clip of ['cover', 'height', 'none'] as const) {
      const html = renderToStaticMarkup(
        <EventDescription
          source="Some prose."
          clip={clip}
          onExpand={() => {}}
          onMeasured={() => {}}
        />,
      )
      expect(html).not.toContain('Read more')
    }
  })

  it('guards the clipped box against being scrolled away from its top', () => {
    // The recovery itself is recoverClippedScroll, tested in display.test.ts
    // over a plain box. What no server render can show is whether this
    // component asks for it, because React serializes no handlers — so this
    // one is read off the source through the parser, like the route's back
    // link (see #/test/source-scan).
    //
    // On the box that clips, which is the one with the scrollport to be
    // scrolled, and on its scroll rather than its focus: focus is one
    // trigger of several, and find-in-page dispatches none.
    const clipping = elementsOf(SOURCE).filter((element) =>
      (classNameOf(element)?.getText() ?? '').includes('lg:overflow-hidden'),
    )
    expect(clipping).toHaveLength(1)
    expect(attributeNames(clipping[0])).toContain('onScroll')
  })

  it('renders nothing at all for whitespace-only prose', () => {
    // Markdown's own no-container contract, upheld through the wrappers:
    // the route's guard is only truthiness, and "   \n  " is truthy.
    const html = renderToStaticMarkup(
      <EventDescription
        source={'   \n  '}
        clip="cover"
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
    expect(html).toBe('')
  })
})
