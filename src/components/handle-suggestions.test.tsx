import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HandleSuggestionList, suggestionOptionId } from './handle-suggestions'
import type { HandleSuggestion } from '#/lib/auth/handle-typeahead'

const SUGGESTIONS: HandleSuggestion[] = [
  {
    did: 'did:plc:alice',
    handle: 'alice.bsky.social',
    displayName: 'Alice',
    avatar: 'https://cdn.example/alice.jpg',
  },
  { did: 'did:plc:bob', handle: 'bob.example.com' },
]

function render(highlightedIndex: number, stale = false): string {
  return renderToStaticMarkup(
    <HandleSuggestionList
      suggestions={SUGGESTIONS}
      highlightedIndex={highlightedIndex}
      listboxId="handle-list"
      stale={stale}
      onPick={() => {}}
    />,
  )
}

describe('HandleSuggestionList', () => {
  it('renders a listbox of options the input can point at', () => {
    const html = render(-1)
    expect(html).toContain('role="listbox"')
    expect(html).toContain('id="handle-list"')
    expect(html).toContain(`id="${suggestionOptionId('handle-list', 0)}"`)
    expect(html).toContain(`id="${suggestionOptionId('handle-list', 1)}"`)
    expect(html.match(/role="option"/g)).toHaveLength(2)
  })

  it('shows the handle, the display name when present, and an avatar slot', () => {
    const html = render(-1)
    expect(html).toContain('alice.bsky.social')
    expect(html).toContain('Alice')
    // Bob has no avatar or display name — the row still renders its handle,
    // and the Avatar fallback keeps the row from collapsing.
    expect(html).toContain('bob.example.com')
    expect(html.match(/data-slot="avatar"/g)).toHaveLength(2)
  })

  it('marks only the highlighted option as selected', () => {
    const html = render(1)
    const selected = html.match(/aria-selected="(true|false)"/g)
    expect(selected).toEqual(['aria-selected="false"', 'aria-selected="true"'])
  })

  it('dims a kept-previous list so it reads as stale, not final', () => {
    expect(render(-1, true)).toContain('opacity-60')
    expect(render(-1, false)).not.toContain('opacity-60')
  })
})
