import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { SRC, classNameOf, eachNode, parse } from '#/test/source-scan'
import { EventDescription } from './event-description'
import type { Element } from '#/test/source-scan'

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
    const html = renderToStaticMarkup(
      <EventDescription
        source="Some prose."
        clip="cover"
        onExpand={() => {}}
        onMeasured={() => {}}
      />,
    )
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
    expect(html).toContain('lg:absolute')
    expect(html).toContain('lg:inset-0')
    expect(html).toContain('lg:min-h-0')
    expect(html).toContain('lg:flex-1')
    expect(html).toContain('lg:overflow-hidden')
    expect(html).not.toMatch(/class="[^"]*(?<![:\w-])absolute/)
    expect(html).not.toMatch(/class="[^"]*(?<![:\w-])overflow-hidden/)
  })

  it('no longer ships a line clamp, measured or guessed', () => {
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
    expect(html).not.toContain('lg:absolute')
    expect(html).not.toContain('lg:inset-0')
    expect(html).not.toMatch(/class="[^"]*(?<![:\w-])max-h-/)
    expect(html).not.toMatch(/class="[^"]*(?<![:\w-])overflow-hidden/)
  })

  it('measures the fixed cap’s fade from the cap, not from the box', () => {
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
    const cap = /lg:max-h-\[(\d+)rem\]/.exec(html)?.[1]
    const to = /lg:mask-b-to-\[(\d+)rem\]/.exec(html)?.[1]
    const from = /lg:mask-b-from-\[(\d+)rem\]/.exec(html)?.[1]
    expect(cap).toBeDefined()
    expect(to).toBe(cap)
    expect(Number(to) - Number(from)).toBe(4)
  })

  it('measures the row cap’s fade off the box, which is cap-height', () => {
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
    const clipping = elementsOf(SOURCE).filter((element) =>
      (classNameOf(element)?.getText() ?? '').includes('lg:overflow-hidden'),
    )
    expect(clipping).toHaveLength(1)
    expect(attributeNames(clipping[0])).toContain('onScroll')
  })

  it('renders nothing at all for whitespace-only prose', () => {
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
