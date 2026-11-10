import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentProps, ReactNode } from 'react'

// A Link throws outside a router, so an anchor stands in and `to` becomes the
// href.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, ...rest }: { to: string } & ComponentProps<'a'>): ReactNode => (
    <a href={to} {...rest} />
  ),
}))

const { FollowNothingNote } = await import('./onboarding')
const { LocaleProvider } = await import('#/lib/i18n/context')

function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, '')
}

describe('FollowNothingNote', () => {
  const html = renderToStaticMarkup(<FollowNothingNote />)

  it('names what is missing, not just that the feed is empty', () => {
    expect(html).toContain('not following any organizations')
  })

  it('points at the search page, which is where you find one', () => {
    expect(html).toContain('href="/events"')
    expect(html).not.toContain('/search')
    expect(html).toMatch(/<a href="\/events"[^>]*>search page<\/a>/)
  })

  // The joining spaces live in the JSX, not the copy, so a dropped `{' '}`
  // renders as "on thesearch page" and nothing else catches it.
  it('joins its three catalog entries into one sentence', () => {
    expect(textOf(html)).toBe(
      'You’re not following any organizations yet — find some on the search page and their events show up here.',
    )
  })

  it('is translated, not pinned to English', () => {
    const de = renderToStaticMarkup(
      <LocaleProvider locale="de">
        <FollowNothingNote />
      </LocaleProvider>,
    )
    expect(textOf(de)).toBe(
      'Du folgst noch keinen Organisationen — finde welche auf der Suchseite und ihre Veranstaltungen erscheinen hier.',
    )
    expect(de).toContain('href="/events"')
  })

  it('takes a class from the caller, for the empty panel it also sits in', () => {
    const spaced = renderToStaticMarkup(<FollowNothingNote className="mt-1" />)
    expect(spaced).toContain('mt-1')
    expect(spaced).toContain('text-muted-foreground')
  })
})
