import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EventDescription } from './event-description'

// Rendered statically, like the skeletons: what these tests pin down is the
// server-rendered shape — the clamp a page with a cover arrives wearing, and
// the absence of one when there is no image to match. The measured clamp and
// the Read more expansion live behind ResizeObserver and matchMedia, which
// only exist in a browser; descriptionClampLines carries the arithmetic and
// is tested in display.test.ts.

const coverRef = { current: null }

describe('EventDescription', () => {
  it('arrives pre-clamped when the page has a cover to match', () => {
    const html = renderToStaticMarkup(
      <EventDescription
        source="Some prose."
        hasCover={true}
        coverRef={coverRef}
      />,
    )
    expect(html).toContain('-webkit-line-clamp')
    // Block flow with margins while clamped: a gap does nothing inside the
    // -webkit-box display the clamp needs.
    expect(html).toContain('space-y-4')
    // No Read more before anything measures an overflow to expand.
    expect(html).not.toContain('Read more')
  })

  it('runs free when there is no cover', () => {
    const html = renderToStaticMarkup(
      <EventDescription
        source="Some prose."
        hasCover={false}
        coverRef={coverRef}
      />,
    )
    expect(html).toContain('Some prose.')
    expect(html).not.toContain('-webkit-line-clamp')
    expect(html).not.toContain('Read more')
  })

  it('renders nothing at all for whitespace-only prose', () => {
    // Markdown's own no-container contract, upheld through the wrappers:
    // the route's guard is only truthiness, and "   \n  " is truthy.
    const html = renderToStaticMarkup(
      <EventDescription
        source={'   \n  '}
        hasCover={true}
        coverRef={coverRef}
      />,
    )
    expect(html).toBe('')
  })
})
