import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentProps, ReactNode } from 'react'

// TagChipLink is a router Link, which throws outside a router. An anchor
// stands in: `to` becomes the href and the className comes through verbatim,
// which is all these tests read.
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    search: _search,
    ...rest
  }: { to: string; search?: unknown } & ComponentProps<'a'>): ReactNode => (
    <a href={to} {...rest} />
  ),
}))

const { TagChipButton, TagChipLink } = await import('./event-chrome')

function classes(html: string): string {
  return html.match(/class="([^"]*)"/)?.[1] ?? ''
}

// VEN-1046: an interest chip reads as a link whichever element it is built
// from, so it has to point the finger cursor. Tailwind v4's Preflight gives
// `button` the default arrow, so the pressable chip has to ask for the
// pointer — the linked one gets it from the anchor and must not hardcode a
// cursor that a disabled state could not then override.
describe('interest chips', () => {
  it('points the finger at the pressable chip', () => {
    const html = renderToStaticMarkup(
      <TagChipButton tag="techno" active={false} onClick={() => {}} />,
    )
    expect(classes(html)).toContain('cursor-pointer')
  })

  it('keeps the disabled chip out of reach', () => {
    const html = renderToStaticMarkup(
      <TagChipButton tag="techno" active={false} disabled onClick={() => {}} />,
    )
    // The two cursors are in one `cn` call, so the later rule wins and the
    // disabled chip never shows a pointer it cannot honour.
    expect(classes(html)).toContain('cursor-not-allowed')
    expect(classes(html).indexOf('cursor-not-allowed')).toBeGreaterThan(
      classes(html).indexOf('cursor-pointer'),
    )
  })

  it('leaves the linked chip on the anchor default', () => {
    const html = renderToStaticMarkup(<TagChipLink tag="techno" />)
    expect(classes(html)).not.toContain('cursor-')
  })
})
