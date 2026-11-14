import { useEffect, useRef } from 'react'
import { AtSign } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '#/components/ui/avatar'
import { useTranslate } from '#/lib/i18n/context'
import { cn } from '#/lib/utils'
import type { HandleSuggestion } from '#/lib/auth/handle-typeahead'

export function suggestionOptionId(listboxId: string, index: number): string {
  return `${listboxId}-option-${index}`
}

// The dropdown half of the sign-in handle combobox (VEN-1068). Presentation
// only — the input owns the open/highlight state, because the two halves
// share one keyboard: arrows move the highlight from the input, and
// aria-activedescendant points here.
export function HandleSuggestionList({
  suggestions,
  highlightedIndex,
  listboxId,
  stale,
  onPick,
}: {
  suggestions: HandleSuggestion[]
  highlightedIndex: number
  listboxId: string
  // The rows are a kept-previous list while a newer term's request is in
  // flight — dimmed so it reads as stale instead of final, the same signal
  // the city picker gives.
  stale: boolean
  onPick: (suggestion: HandleSuggestion) => void
}) {
  const t = useTranslate()
  // Eight rows overflow max-h-64, and the highlight is driven from the
  // input's keyboard rather than focus — so without this, arrowing past the
  // fold moves aria-activedescendant onto a row the viewer cannot see.
  const listRef = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (highlightedIndex < 0) return
    listRef.current?.children
      .item(highlightedIndex)
      ?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIndex])

  return (
    <ul
      ref={listRef}
      id={listboxId}
      role="listbox"
      aria-label={t('login.matchingAccounts')}
      className={cn(
        'absolute inset-x-0 top-full z-10 mt-1 max-h-64 overflow-auto rounded-lg border border-border/60 bg-card py-1 shadow-md',
        stale && 'opacity-60',
      )}
      // On the list itself, not the rows: a mousedown anywhere in here — a
      // row, the padding, the scrollbar of an overflowing list — must not
      // blur the input, whose onBlur closes this list mid-interaction.
      onMouseDown={(mouseEvent) => mouseEvent.preventDefault()}
    >
      {suggestions.map((suggestion, index) => (
        <li
          key={suggestion.did}
          id={suggestionOptionId(listboxId, index)}
          role="option"
          aria-selected={index === highlightedIndex}
          className={cn(
            'flex cursor-pointer items-center gap-2.5 px-3 py-2',
            index === highlightedIndex ? 'bg-accent' : 'hover:bg-accent/50',
          )}
          onClick={() => onPick(suggestion)}
        >
          {/* Decorative: the handle beside it says who this is. The fallback
              keeps a dead or missing image from collapsing the row. */}
          <Avatar className="size-6 shrink-0">
            <AvatarImage
              src={suggestion.avatar}
              alt=""
              loading="lazy"
              className="object-cover"
            />
            <AvatarFallback aria-hidden>
              <AtSign className="size-3.5 text-muted-foreground" />
            </AvatarFallback>
          </Avatar>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">
              {suggestion.handle}
            </span>
            {suggestion.displayName ? (
              <span className="block truncate text-xs text-muted-foreground">
                {suggestion.displayName}
              </span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  )
}
