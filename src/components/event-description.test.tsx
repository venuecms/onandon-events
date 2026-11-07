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
        clipped={true}
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
    // The `min` is the cue's floor against a short box, not decoration: a
    // bare 4rem over the shortest prose coverCanCap admits fades all but one
    // of its four lines.
    expect(html).toContain('lg:mask-b-from-[calc(100%-min(4rem,33%))]')
    expect(
      renderToStaticMarkup(
        <EventDescription
          source="Some prose."
          clipped={false}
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
        clipped={true}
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
        clipped={true}
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
    expect(html).not.toContain('-webkit-line-clamp')
    expect(html).not.toContain('style=')
  })

  it('runs free with nothing to cap against', () => {
    // No cover at all, or one that declares no dimensions and so reserves
    // no row height — capping to either would clip the prose to nothing.
    const html = renderToStaticMarkup(
      <EventDescription
        source="Some prose."
        clipped={false}
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
    expect(html).toContain('Some prose.')
    expect(html).not.toContain('lg:absolute')
    expect(html).not.toContain('lg:overflow-hidden')
  })

  it('offers no Read more until something has measured an overflow', () => {
    // The button is the one part that waits for the client: a server render
    // cannot know whether the clip hides anything, and a Read more that
    // expands nothing is worse than none.
    for (const capped of [true, false]) {
      const html = renderToStaticMarkup(
        <EventDescription
          source="Some prose."
          clipped={capped}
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
        clipped={true}
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
    expect(html).toBe('')
  })
})
