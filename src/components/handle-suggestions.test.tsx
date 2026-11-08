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

function render(highlightedIndex: number): string {
  return renderToStaticMarkup(
    <HandleSuggestionList
      suggestions={SUGGESTIONS}
      highlightedIndex={highlightedIndex}
      listboxId="handle-list"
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

  it('shows handle, display name, and avatar when present', () => {
    const html = render(-1)
    expect(html).toContain('alice.bsky.social')
    expect(html).toContain('Alice')
    expect(html).toContain('https://cdn.example/alice.jpg')
    // Bob has no avatar or display name — the row still renders its handle.
    expect(html).toContain('bob.example.com')
  })

  it('marks only the highlighted option as selected', () => {
    const html = render(1)
    const selected = html.match(/aria-selected="(true|false)"/g)
    expect(selected).toEqual(['aria-selected="false"', 'aria-selected="true"'])
  })
})
