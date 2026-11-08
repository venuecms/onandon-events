import { AtSign } from 'lucide-react'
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
  onPick,
}: {
  suggestions: HandleSuggestion[]
  highlightedIndex: number
  listboxId: string
  onPick: (suggestion: HandleSuggestion) => void
}) {
  return (
    <ul
      id={listboxId}
      role="listbox"
      aria-label="Matching accounts"
      className="absolute inset-x-0 top-full z-10 mt-1 max-h-64 overflow-auto rounded-lg border border-border/60 bg-card py-1 shadow-md"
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
          // Picking must beat the input's blur: mousedown would move focus
          // and close the list before the click ever landed.
          onMouseDown={(mouseEvent) => mouseEvent.preventDefault()}
          onClick={() => onPick(suggestion)}
        >
          {suggestion.avatar ? (
            <img
              src={suggestion.avatar}
              alt=""
              loading="lazy"
              className="size-6 shrink-0 rounded-full"
            />
          ) : (
            <span
              className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted"
              aria-hidden
            >
              <AtSign className="size-3.5 text-muted-foreground" />
            </span>
          )}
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
