import { useCallback, useMemo, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { XIcon } from 'lucide-react'
import { TagChipLink } from '#/components/event-chrome'
import { FollowPill } from '#/components/venue-actions'
import { VerifiedTick } from '#/components/verified-tick'
import { venueAccentClass } from '#/lib/display'
import { DISCOVERY_RAIL_MEDIA, RAIL_PANEL } from '#/lib/layout'
import { patchFollowedVenues } from '#/lib/curation/queries'
import { discoveryQuery } from '#/lib/onboarding/queries'
import {
  followSuggestions,
  suggestionLabel,
} from '#/lib/onboarding/suggestions'
import { useMediaQuery } from '#/lib/use-media-query'
import { cn } from '#/lib/utils'
import type { FollowSuggestion } from '#/lib/onboarding/suggestions'

// The third column of For You (VEN-1032): Follow Suggestions over a
// "Genres, Artforms & Topics" chip cloud, per the Riso-Style frames.
//
// Everything here is secondary to the two columns beside it, and the whole
// component is written around that. It fetches for itself after mount rather
// than joining the landing page's loader — the same shape PublicActivityColumn
// uses and for the same reason (VEN-978): the rail is `hidden xl:flex`, so
// below 1280px it must cost nothing at all, and the payload behind it
// (resolved starter packs plus the index's top tags) is far too expensive to
// put in front of a document that doesn't paint it. DISCOVERY_RAIL_MEDIA is
// what makes that true of the fetch as well as of the paint.
//
// It also never reports a failure. A rail that cannot be loaded renders as no
// rail: the page it is beside is complete without it, and "suggestions
// couldn't be loaded" is an apology for something nobody asked for.

export function DiscoveryRail({
  // Who is looking. It keys the cached payload — which carries this
  // viewer's follow list and saved picks, and would otherwise outlive a
  // logout into the next viewer's session — and it is what says whether the
  // rows carry a follow pill at all. Signed out they do not, the same rule
  // the card's venue row follows: a pill there could only report a write
  // that is going to be refused, where the venue name beside it links to a
  // page whose follow control explains that.
  viewerDid,
  // The viewer's follows as the *feed* knows them, so a venue followed from
  // a card's pill is not offered here a moment later. The payload carries
  // its own copy too, and the two are unioned rather than one chosen: that
  // one is the account's state at fetch time, this one is the tab's state
  // now, and neither is a superset of the other.
  followedDids,
}: {
  viewerDid: string | null
  followedDids: readonly string[]
}) {
  const queryClient = useQueryClient()
  // The gate that makes "costs nothing below xl" true rather than a comment:
  // `hidden xl:flex` stops the rail being *painted*, not being mounted, so
  // without this a phone would pay the onboarding read for a column it never
  // sees — exactly the waste activity/column.ts exists to avoid. `false`
  // when the viewport cannot be observed at all, the opposite of that
  // column's guess, because the two are not the same bet: that column is the
  // only thing on a signed-out landing page, where an empty one is the page
  // failing, and this is a third column of suggestions nobody asked for.
  const onScreen = useMediaQuery(DISCOVERY_RAIL_MEDIA, false)
  // Latched, for the same reason the activity column's gate is (VEN-978):
  // `enabled` going false→true refetches a stale entry, and the answers
  // this query refuses to keep are stale on arrival — so without the latch,
  // dragging a window back and forth across 1280px re-pays a 1000-event
  // scan and an appview label fan-out on every crossing, uncapped.
  const everOnScreen = useRef(false)
  if (onScreen === true) everOnScreen.current = true
  const { data } = useQuery({
    ...discoveryQuery(viewerDid),
    enabled: onScreen !== null && (onScreen || everOnScreen.current),
  })

  // The same write the feed's cards make, through the same helper: a follow
  // from either surface has to reach both cached payloads, or the other one
  // keeps offering the venue for the rest of its window. It cannot re-rank
  // the list it is sitting in, because the membership below is frozen and
  // only the pill state is live.
  const onFollowingChange = useCallback(
    (did: string, following: boolean) => {
      patchFollowedVenues(queryClient, viewerDid, [did], following)
    },
    [queryClient, viewerDid],
  )

  // Two different questions off the same two lists, and conflating them is
  // what makes a follow rail feel broken either way round:
  //
  //  - *Which rows to show* is frozen at the first payload. The rows a
  //    viewer is reading must not re-rank under them as they follow things,
  //    and both inputs move while the rail is on screen (a card's pill
  //    patches the feed's list, a rail follow patches the payload's).
  //    Captured in a ref rather than state because nothing should re-render
  //    when it is taken, and written during render because it is consumed in
  //    the same one — idempotent, so StrictMode's double render agrees.
  //  - *What each pill says* is live. A venue followed from a card a moment
  //    ago must not still be offered here as "Follow"; the row stays, and
  //    the pill on it says Following.
  const baseline = useRef<string[] | null>(null)
  if (data && baseline.current === null) {
    baseline.current = [...followedDids, ...data.followedDids]
  }
  const frozen = baseline.current
  const suggestions = useMemo(
    () => (data && frozen ? followSuggestions(data.packs, frozen) : []),
    [data, frozen],
  )
  const live = useMemo(
    () => new Set([...followedDids, ...(data?.followedDids ?? [])]),
    [followedDids, data],
  )
  const tags = data?.interestOptions ?? []

  if (suggestions.length === 0 && tags.length === 0) return null

  return (
    // `xl:`, matching LANDING_COLUMNS' third track exactly: a rail that
    // painted at a width the grid has no column for would land under the
    // feed as a full-width block.
    <aside className="hidden xl:flex xl:flex-col xl:gap-8">
      {suggestions.length > 0 ? (
        <FollowSuggestions
          suggestions={suggestions}
          following={viewerDid === null ? null : live}
          onFollowingChange={onFollowingChange}
        />
      ) : null}
      {tags.length > 0 ? (
        <TopicCloud tags={tags.map((option) => option.value)} />
      ) : null}
    </aside>
  )
}

// Closable per the frames' ✕, but only for this visit — unlike the activity
// column, whose closed state is written to the device. The difference is what
// closing means: that column is a feed the viewer may not want, where this is
// a list of suggestions that is *different every time*, and a dismissal
// persisted to localStorage would quietly retire the app's only discovery
// surface on the strength of one "not these".
function FollowSuggestions({
  suggestions,
  following,
  onFollowingChange,
}: {
  suggestions: FollowSuggestion[]
  // Which of these the viewer follows *now* — live, where the row list is
  // frozen. null signed out: no pills at all. See DiscoveryRail.
  following: ReadonlySet<string> | null
  onFollowingChange: (did: string, following: boolean) => void
}) {
  const [closed, setClosed] = useState(false)
  if (closed) return null
  return (
    <section aria-label="Follow suggestions" className="flex flex-col gap-3">
      <div className="flex items-center gap-4">
        <h2 className="font-display text-xl font-bold">Follow Suggestions</h2>
        <button
          type="button"
          onClick={() => setClosed(true)}
          className="ml-auto text-muted-foreground transition hover:text-foreground"
          aria-label="Hide follow suggestions"
        >
          <XIcon className="size-4" aria-hidden />
        </button>
      </div>
      <div className={cn(RAIL_PANEL, 'flex flex-col gap-3')}>
        <ul className="flex flex-col gap-3">
          {suggestions.map((suggestion) => {
            const label = suggestionLabel(suggestion)
            return (
              <li
                key={suggestion.did}
                className="flex items-center justify-between gap-2"
              >
                {/* `min-w-0` on the names column, or a long venue name is a
                    flex item whose automatic minimum size is its own text
                    and it pushes the pill out of the 260px track. */}
                <div className="flex min-w-0 items-center gap-1.5">
                  <Link
                    to="/venues/$did"
                    params={{ did: suggestion.did }}
                    className={cn(
                      'truncate text-sm font-semibold hover:underline',
                      venueAccentClass(label),
                    )}
                  >
                    {label}
                  </Link>
                  {suggestion.claimed ? <VerifiedTick name={label} /> : null}
                </div>
                {following ? (
                  <FollowPill
                    did={suggestion.did}
                    // A rail row *is* a publisher — loadVenueLabels titles
                    // it from the repo — so here the name beside it is the
                    // right subject, unlike on a card.
                    subject={label}
                    following={following.has(suggestion.did)}
                    onFollowingChange={onFollowingChange}
                  />
                ) : null}
              </li>
            )
          })}
        </ul>
        {/* The frames' "see all suggestions". /welcome is where the full
            packs live — the same venues, grouped by theme, with a follow-all
            on each — so this is a link to it rather than a second screen. */}
        <Link
          to="/welcome"
          className="text-center text-sm font-semibold hover:underline"
        >
          see all suggestions
        </Link>
      </div>
    </section>
  )
}

// The frames' "Genres, Artforms & Topics" chip cloud. The tags are the top
// of the index's own tag facet — the same list /welcome's interest picker
// offers — so the cloud is what the network is actually publishing rather
// than a fixed taxonomy. (The heading names three kinds of thing; atproto
// calendar records carry one undifferentiated tag list, so one cloud is all
// there is to draw. See atproto-record-tags-standard.)
function TopicCloud({ tags }: { tags: string[] }) {
  return (
    <section
      aria-label="Genres, artforms and topics"
      className="flex flex-col gap-3"
    >
      <h2 className="font-display text-xl font-bold">
        Genres, Artforms &amp; Topics
      </h2>
      <div className="flex flex-wrap gap-1.5">
        {tags.map((tag) => (
          <TagChipLink key={tag} tag={tag} />
        ))}
      </div>
    </section>
  )
}
