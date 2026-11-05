import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { CheckIcon, ChevronsUpDownIcon, XIcon } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '#/components/ui/command'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '#/components/ui/popover'
import { PUBLIC_READ_STALE_TIME } from '#/lib/query-cache'
import { matchingFacetOptions, withSelectedOptions } from '#/lib/events/filter'
import { fetchFacetOptions } from '#/lib/events/functions'
import { useDebouncedValue } from '#/lib/use-debounced-value'
import { cn } from '#/lib/utils'
import type { FacetKind, FacetOption } from '#/lib/events/filter'

// Searchable filter picker: facet values can number in the thousands, so the
// list is never enumerated client-side. The server returns a bounded top-N
// for what the user has typed (see fetchFacetOptions) and cmdk's own
// filtering stays off — the query already did the narrowing. The exception is a
// page that already holds its whole list (`options`), which narrows it here.
export function FacetCombobox({
  facet,
  placeholder,
  value,
  values,
  options: ownOptions,
  label,
  onSelect,
}: {
  facet: FacetKind
  placeholder: string
  // Currently selected value (selection identity for the checkmark),
  // undefined when unset.
  value: string | undefined
  // Set for a picker holding several values at once. It stays open between
  // picks, and onSelect reports the value pressed for the caller to toggle.
  values?: string[]
  // The complete list of values, in place of the server lookup.
  options?: string[]
  // Optional trigger text when it differs from the selected value (e.g. a
  // geolocation chip with no city value). A set label also means there is an
  // active state to clear.
  label?: string
  // undefined clears the facet.
  onSelect: (option: FacetOption | undefined) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const q = useDebouncedValue(query.trim(), 200)

  const selected = values ?? (value === undefined ? [] : [value])

  const {
    data: fetched = [],
    isFetching,
    isError,
  } = useQuery({
    queryKey: ['facet-options', facet, q],
    queryFn: () => fetchFacetOptions({ data: { facet, q } }),
    enabled: open && !ownOptions,
    placeholderData: keepPreviousData,
    staleTime: PUBLIC_READ_STALE_TIME,
  })

  const typed = query.trim()
  const narrowed = useMemo(
    () => ownOptions && matchingFacetOptions(ownOptions, typed),
    [ownOptions, typed],
  )
  const matches = narrowed ?? fetched
  const options =
    values && !typed ? withSelectedOptions(matches, selected) : matches
  const selectedKeys = new Set(selected.map((s) => s.toLowerCase()))
  const summary =
    selected.length > 1
      ? `${selected[0]} +${selected.length - 1}`
      : selected.at(0)

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal sm:w-44"
        >
          <span className="truncate">{label ?? summary ?? placeholder}</span>
          <ChevronsUpDownIcon
            className="size-4 shrink-0 opacity-50"
            aria-hidden
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-60 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder={`Search ${placeholder.toLowerCase()}…`}
          />
          {/* Dim while a lookup is in flight so a kept-previous list reads
              as stale instead of final. */}
          <CommandList className={cn(isFetching && 'opacity-60')}>
            <CommandEmpty>
              {isError
                ? 'Couldn’t load options — try again.'
                : isFetching
                  ? 'Searching…'
                  : 'No matches.'}
            </CommandEmpty>
            {options.map((option) => (
              <CommandItem
                key={option.value}
                value={option.value}
                onSelect={() => {
                  onSelect(option)
                  if (!values) setOpen(false)
                }}
              >
                <CheckIcon
                  className={cn(
                    selectedKeys.has(option.value.toLowerCase())
                      ? 'opacity-100'
                      : 'opacity-0',
                  )}
                  aria-hidden
                />
                <span className="flex-1 truncate">{option.value}</span>
              </CommandItem>
            ))}
          </CommandList>
          {/* Outside the Command list on purpose: facet values are untrusted
              strings, so the clear control must not share cmdk's value
              namespace, and it must never steal the default Enter highlight
              from a typed match. */}
          {selected.length > 0 || label ? (
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground flex w-full items-center gap-2 border-t px-3 py-2 text-sm"
              onClick={() => {
                onSelect(undefined)
                setOpen(false)
              }}
            >
              <XIcon className="size-4" aria-hidden />
              Clear {placeholder.toLowerCase()}
            </button>
          ) : null}
        </Command>
      </PopoverContent>
    </Popover>
  )
}
