import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentProps, ReactNode } from 'react'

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
    expect(classes(html)).toContain('cursor-not-allowed')
    expect(classes(html).indexOf('cursor-not-allowed')).toBeGreaterThan(
      classes(html).indexOf('cursor-pointer'),
    )
  })

  it('leaves the linked chip on the anchor default', () => {
    const html = renderToStaticMarkup(<TagChipLink tag="techno" />)
    expect(classes(html)).not.toContain('cursor-')
  })

  it('tells a crawler not to follow the chip', () => {
    const html = renderToStaticMarkup(<TagChipLink tag="techno" />)
    expect(html).toContain('rel="nofollow"')
  })
})
