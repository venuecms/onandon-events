import { useEffect, useRef } from 'react'
import { AtSign } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '#/components/ui/avatar'
import { useTranslate } from '#/lib/i18n/context'
import { cn } from '#/lib/utils'
import type { HandleSuggestion } from '#/lib/auth/handle-typeahead'

export function suggestionOptionId(listboxId: string, index: number): string {
  return `${listboxId}-option-${index}`
}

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
  stale: boolean
  onPick: (suggestion: HandleSuggestion) => void
}) {
  const t = useTranslate()
  // The highlight is driven from the input, not focus, so the list scrolls it
  // into view itself.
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
      // On the list, not the rows: any mousedown in here would blur the input,
      // which closes the list.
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
