import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FeedViewSwitch } from './feed-view-switch'
import { en } from '#/lib/i18n/messages/en'
import type { FeedView } from '#/lib/curation/feed-view'

function render(view: FeedView): string {
  return renderToStaticMarkup(
    <FeedViewSwitch view={view} onChange={() => {}} />,
  )
}

// The opening tag of each button, so an assertion about one cannot be
// satisfied by an attribute on the other.
function buttons(html: string): string[] {
  return [...html.matchAll(/<button[^>]*>/g)].map((match) => match[0])
}

function pressed(html: string): string[] {
  return buttons(html)
    .filter((tag) => tag.includes('aria-pressed="true"'))
    .map((tag) => /aria-label="([^"]*)"/.exec(tag)?.[1] ?? '')
}

describe('the feed view switch', () => {
  it('offers both shapes, each named for a reader with no icons', () => {
    const html = render('grid')
    expect(buttons(html)).toHaveLength(2)
    expect(html).toContain(`aria-label="${en['home.viewGrid']}"`)
    expect(html).toContain(`aria-label="${en['home.viewList']}"`)
    // The pair is one control, so a reader hears what the two choices are for.
    expect(html).toContain(en['home.viewLabel'])
  })

  it('says which shape is on, rather than only looking like it', () => {
    expect(pressed(render('grid'))).toEqual([en['home.viewGrid']])
    expect(pressed(render('list'))).toEqual([en['home.viewList']])
  })

  it('is a button pair, not a submit that would post the page it sits on', () => {
    expect(
      buttons(render('grid')).filter((tag) => tag.includes('type="button"')),
    ).toHaveLength(2)
  })
})
