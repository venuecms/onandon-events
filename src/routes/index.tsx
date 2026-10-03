import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { SearchIcon, XIcon } from 'lucide-react'
import { EventCard } from '#/components/event-card'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { fetchEvents } from '#/lib/events/functions'
import { cleanParam } from '#/lib/search'

type EventsSearch = {
  q?: string
  location?: string
  mode?: string
  tag?: string
  artist?: string
}

export const Route = createFileRoute('/')({
  validateSearch: (search: Record<string, unknown>): EventsSearch => ({
    q: cleanParam(search.q),
    location: cleanParam(search.location),
    mode: cleanParam(search.mode),
    tag: cleanParam(search.tag),
    artist: cleanParam(search.artist),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => fetchEvents({ data: deps }),
  component: Home,
})

function FacetSelect({
  placeholder,
  value,
  options,
  onChange,
}: {
  placeholder: string
  value: string | undefined
  options: string[]
  onChange: (value: string | undefined) => void
}) {
  if (options.length === 0) return null
  return (
    <Select
      value={value ?? 'all'}
      onValueChange={(v) => onChange(v === 'all' ? undefined : v)}
    >
      <SelectTrigger className="w-full sm:w-44">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{placeholder}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o} value={o}>
            {o}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function Home() {
  const { events, facets, total } = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const [query, setQuery] = useState(search.q ?? '')

  const apply = (patch: Partial<EventsSearch>) => {
    void navigate({
      search: (prev: EventsSearch): EventsSearch => {
        const next = { ...prev, ...patch }
        return {
          q: cleanParam(next.q),
          location: cleanParam(next.location),
          mode: cleanParam(next.mode),
          tag: cleanParam(next.tag),
          artist: cleanParam(next.artist),
        }
      },
    })
  }

  const hasFilters = Boolean(
    search.q || search.location || search.mode || search.tag || search.artist,
  )

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight">Upcoming events</h1>
        <p className="text-muted-foreground">
          {total} events aggregated from the open social web.
        </p>
      </section>

      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-center"
        onSubmit={(e) => {
          e.preventDefault()
          apply({ q: query })
        }}
      >
        <div className="relative flex-1">
          <SearchIcon
            className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search events, artists, places…"
            className="pl-9"
            name="q"
          />
        </div>
        <Button type="submit">Search</Button>
      </form>

      <div className="flex flex-wrap gap-2">
        <FacetSelect
          placeholder="Location"
          value={search.location}
          options={facets.locations}
          onChange={(location) => apply({ location })}
        />
        <FacetSelect
          placeholder="Tag"
          value={search.tag}
          options={facets.tags}
          onChange={(tag) => apply({ tag })}
        />
        <FacetSelect
          placeholder="Artist"
          value={search.artist}
          options={facets.artists}
          onChange={(artist) => apply({ artist })}
        />
        <FacetSelect
          placeholder="Mode"
          value={search.mode}
          options={facets.modes}
          onChange={(mode) => apply({ mode })}
        />
        {hasFilters ? (
          <Button
            variant="ghost"
            onClick={() => {
              setQuery('')
              void navigate({ search: {} })
            }}
          >
            <XIcon className="size-4" aria-hidden />
            Clear
          </Button>
        ) : null}
      </div>

      {events.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          {hasFilters
            ? 'No events match these filters yet.'
            : 'No events in the index yet — check back soon.'}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {events.map((event) => (
            <EventCard key={event.uri} event={event} />
          ))}
        </div>
      )}
    </div>
  )
}
