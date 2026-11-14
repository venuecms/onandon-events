import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { VenueNewsPanel } from './venue-news'
import type { VenuePost } from '#/lib/posts/types'

const DID = 'did:plc:venue'
const NOW = new Date('2026-11-08T12:00:00.000Z')

function post(n: number, createdAt: string): VenuePost {
  return {
    uri: `at://${DID}/app.bsky.feed.post/rkey${n}`,
    text: `post text ${n}`,
    createdAt,
  }
}

function render(
  overrides: Partial<Parameters<typeof VenueNewsPanel>[0]> = {},
): string {
  return renderToStaticMarkup(
    <VenueNewsPanel
      name="Larry’s Corner"
      avatar="https://cdn.test/avatar.jpg"
      posts={[]}
      degraded={false}
      pending={false}
      now={NOW}
      {...overrides}
    />,
  )
}

describe('VenueNewsPanel', () => {
  it('renders a card per post: name, relative time, text, permalink', () => {
    const html = render({
      posts: [
        post(1, '2026-11-08T11:48:00.000Z'),
        post(2, '2026-11-06T12:00:00.000Z'),
      ],
    })
    expect(html).toContain('Larry’s Corner')
    expect(html).toContain('12 mins ago')
    expect(html).toContain('2 days ago')
    expect(html).toContain('post text 1')
    expect(html).toContain('post text 2')
    // The permalink is cut from the at-uri, so the two cannot disagree.
    expect(html).toContain(
      `https://bsky.app/profile/${encodeURIComponent(DID)}/post/rkey1`,
    )
    // External links: a post opens on bsky.app in a new tab, without an
    // opener reference back to this page.
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noreferrer"')
    expect(html.match(/<li\b/g)).toHaveLength(2)
  })

  it('always has an avatar disc: the account initial stands in for a missing image', () => {
    // Radix's AvatarImage renders only once the image loads, so the static
    // markup shows the fallback — which is exactly the degraded path a
    // broken CDN blob takes at runtime.
    const html = render({
      avatar: undefined,
      posts: [post(1, '2026-11-08T11:00:00.000Z')],
    })
    expect(html).toContain('>L<')
    expect(html).toContain('post text 1')
  })

  it('tells a failed read apart from an account that posted nothing', () => {
    const degraded = render({ degraded: true })
    expect(degraded).toContain('News couldn’t be loaded right now.')
    expect(degraded).not.toContain('No posts yet.')

    const empty = render()
    expect(empty).toContain('No posts yet.')
    // The empty state names whose silence it is.
    expect(empty).toContain('Larry’s Corner')
  })

  it('says it is loading before it claims there are no posts', () => {
    const html = render({ pending: true })
    expect(html).toContain('Loading news…')
    expect(html).not.toContain('No posts yet.')
  })

  it('is a named region with the frame’s News heading', () => {
    const html = render()
    expect(html).toContain('aria-label="News"')
    expect(html).toMatch(/<h2[^>]*>News<\/h2>/)
  })
})
