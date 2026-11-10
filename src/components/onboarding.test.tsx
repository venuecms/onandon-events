import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentProps, ReactNode } from 'react'

// The note is a router Link in a sentence, and a Link throws outside a router.
// An anchor stands in: `to` becomes the href, which is the half of this the
// markup has to be right about.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, ...rest }: { to: string } & ComponentProps<'a'>): ReactNode => (
    <a href={to} {...rest} />
  ),
}))

const { FollowNothingNote } = await import('./onboarding')
const { LocaleProvider } = await import('#/lib/i18n/context')

/** The note's words, with the markup around the link taken out. */
function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, '')
}

// VEN-1098: a signed-in viewer who follows nobody lands on For You and stays
// there, so the page owes them the sentence the bounce to /welcome used to be.
// Rendered rather than source-read because the claim is about the words and the
// destination, and the destination is a prop the router resolves.
describe('FollowNothingNote', () => {
  const html = renderToStaticMarkup(<FollowNothingNote />)

  it('names what is missing, not just that the feed is empty', () => {
    // "Nothing here yet" is the panel's line and says nothing about why. This
    // one has to be about the follow list, which is what the viewer can fix.
    expect(html).toContain('not following any organizations')
  })

  it('points at the search page, which is where you find one', () => {
    // /events, not the /search alias: that one redirects, pushing a history
    // entry the redirect then replaces — the same reason the bottom nav's
    // Search tab points straight at the listing.
    expect(html).toContain('href="/events"')
    expect(html).not.toContain('/search')
    // The link says where it goes, rather than being a bare "here".
    expect(html).toMatch(/<a href="\/events"[^>]*>search page<\/a>/)
  })

  // The sentence is three catalog entries with a <Link> between them, so the
  // spaces that join them live in the JSX rather than in the copy. A dropped
  // `{' '}` still renders — as "on thesearch page" — and no other check sees it.
  it('joins its three catalog entries into one sentence', () => {
    expect(textOf(html)).toBe(
      'You’re not following any organizations yet — find some on the search page and their events show up here.',
    )
  })

  // The same sentence in a locale the catalog translates, which is the half the
  // English assertions above cannot tell apart from the copy being hardcoded.
  it('is translated, not pinned to English', () => {
    const de = renderToStaticMarkup(
      <LocaleProvider locale="de">
        <FollowNothingNote />
      </LocaleProvider>,
    )
    expect(textOf(de)).toBe(
      'Du folgst noch keinen Organisationen — finde welche auf der Suchseite und ihre Veranstaltungen erscheinen hier.',
    )
    // The destination is the route, not copy, so it survives translation.
    expect(de).toContain('href="/events"')
  })

  it('takes a class from the caller, for the empty panel it also sits in', () => {
    // Two homes, one component: above the grid when the feed has cards, and
    // inside the empty panel when it has none, where it needs the panel's
    // spacing.
    const spaced = renderToStaticMarkup(<FollowNothingNote className="mt-1" />)
    expect(spaced).toContain('mt-1')
    expect(spaced).toContain('text-muted-foreground')
  })
})
