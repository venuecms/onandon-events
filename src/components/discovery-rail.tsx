import { useCallback, useMemo, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { XIcon } from 'lucide-react'
import { TagChipButton, TagChipLink } from '#/components/event-chrome'
import { Avatar, AvatarFallback, AvatarImage } from '#/components/ui/avatar'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardFooter } from '#/components/ui/card'
import { FollowButton } from '#/components/venue-actions'
import { VerifiedTick } from '#/components/verified-tick'
import { COLUMN_TITLE, DISCOVERY_RAIL_MEDIA, RAIL_PANEL } from '#/lib/layout'
import { RAIL_TOPIC_PAGE, visibleTopics } from '#/lib/curation/feed'
import { patchFollowedVenues } from '#/lib/curation/queries'
import { readRegion, tagKey } from '#/lib/onboarding/first-run'
import {
  discoveryQuery,
  followSuggestionsQuery,
} from '#/lib/onboarding/queries'
import {
  suggestionLabel,
  visibleSuggestions,
} from '#/lib/onboarding/suggestions'
import { useMediaQuery } from '#/lib/use-media-query'
import type { ReactNode } from 'react'
import type { FollowSuggestion } from '#/lib/onboarding/suggestions'

// The third column of For You (VEN-1032): Follow Suggestions over a
// "Genres, Artforms & Topics" chip cloud, per the Riso-Style frames.
//
// Everything here is secondary to the two columns beside it, and the whole
// component is written around that. It fetches for itself after mount rather
// than joining the landing page's loader — the same shape PublicActivityColumn
// uses and for the same reason (VEN-978): the rail is `hidden xl:flex`, so
// below 1280px it must cost nothing at all, and the reads behind it (claimed
// venues ranked by distance, the index's top tags) are far too expensive to put
// in front of a document that doesn't paint them. DISCOVERY_RAIL_MEDIA is what
// makes that true of the fetches as well as of the paint.
//
// It also never reports a failure. A rail that cannot be loaded renders as no
// rail: the page it is beside is complete without it, and "suggestions
// couldn't be loaded" is an apology for something nobody asked for.

const NO_DIDS: ReadonlySet<string> = new Set()

// The default for surfaces with no feed in hand (the signed-out landing, the
// event page): module-level because the prop feeds the suggestion memo below,
// and an inline `[]` would be a new array each render. Here rather than a
// copy per route, since the stability requirement is this component's own
// memoisation detail.
const NO_FOLLOWS: readonly string[] = []

// The cloud as the personal feed drives it: that feed's own tags, selecting
// filters on the page the rail is beside.
export type RailTopics = {
  tags: string[]
  activeTags: string[]
  onToggle: (tag: string) => void
}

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
  // now, and neither is a superset of the other. Absent on surfaces with no
  // feed, where the payload's copy is all there is.
  followedDids = NO_FOLLOWS,
  // Absent signed out, where there is no feed to take tags from or to filter:
  // the cloud is then the index's top tags, linking on to All Events.
  topics,
}: {
  viewerDid: string | null
  followedDids?: readonly string[]
  topics?: RailTopics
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
  const enabled = onScreen !== null && (onScreen || everOnScreen.current)
  const { data } = useQuery({ ...discoveryQuery(viewerDid), enabled })
  // The region this device picked. Read once per mount, since it is part of the
  // query key below and the rows must not change under the viewer. Picking a
  // region happens on /welcome, so coming back here is a new mount. Nothing is
  // painted from it until the fetch lands, so hydration has nothing to compare.
  const [region] = useState(() => readRegion())
  const { data: candidates } = useQuery({
    ...followSuggestionsQuery(viewerDid, region),
    enabled,
  })

  // Venues followed or unfollowed from this rail's own pills. See below.
  const [usedHere, setUsedHere] = useState<ReadonlySet<string>>(NO_DIDS)

  // The same write the feed's cards make, through the same helper: a follow
  // from either surface has to reach both cached payloads, or the other one
  // keeps offering the venue for the rest of its window.
  const onFollowingChange = useCallback(
    (did: string, following: boolean) => {
      setUsedHere((used) => (used.has(did) ? used : new Set(used).add(did)))
      patchFollowedVenues(queryClient, viewerDid, [did], following)
    },
    [queryClient, viewerDid],
  )

  // Both lists move while the rail is on screen (a card's pill patches the feed's,
  // a rail follow the payload's), and the two kinds of follow behave differently:
  //
  //  - One made from a card takes the venue out of the rail and the next row moves
  //    up. The read sends more rows than are shown for this. It is an account the
  //    viewer already follows, so it is no longer a suggestion.
  //  - One made from the rail's own pill keeps its row, which then says Following.
  //    A row that vanished under the click could not be undone, and every row below
  //    it would jump.
  const live = useMemo(
    () => new Set([...followedDids, ...(data?.followedDids ?? [])]),
    [followedDids, data],
  )
  const suggestions = useMemo(
    () =>
      candidates
        ? visibleSuggestions(candidates.suggestions, live, usedHere)
        : [],
    [candidates, live, usedHere],
  )
  const publicTags = data?.interestOptions.map((option) => option.value) ?? []
  const hasTopics = (topics?.tags ?? publicTags).length > 0

  if (suggestions.length === 0 && !hasTopics) return null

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
      {hasTopics ? (
        topics ? (
          <FeedTopics topics={topics} />
        ) : (
          <TopicCloud>
            {publicTags.map((tag) => (
              <TagChipLink key={tag} tag={tag} />
            ))}
          </TopicCloud>
        )
      ) : null}
    </aside>
  )
}

function FeedTopics({ topics }: { topics: RailTopics }) {
  const [count, setCount] = useState(RAIL_TOPIC_PAGE)
  return (
    <TopicCloud
      footer={
        count < topics.tags.length ? (
          <Button
            type="button"
            variant="link"
            className="self-start px-0 text-foreground"
            onClick={() => setCount((shown) => shown + RAIL_TOPIC_PAGE)}
          >
            show more
          </Button>
        ) : null
      }
    >
      {visibleTopics(topics.tags, count, topics.activeTags).map((tag) => (
        <TagChipButton
          key={tag}
          tag={tag}
          active={topics.activeTags.some((t) => tagKey(t) === tagKey(tag))}
          onClick={() => topics.onToggle(tag)}
        />
      ))}
    </TopicCloud>
  )
}

// Closable per the frames' ✕, but only for this visit — unlike the activity
// column, whose closed state is written to the device. The difference is what
// closing means: that column is a feed the viewer may not want, where this is
// a list of suggestions that changes with where the viewer is, and a dismissal
// persisted to localStorage would quietly retire the app's only discovery
// surface on the strength of one "not these".
function FollowSuggestions({
  suggestions,
  following,
  onFollowingChange,
}: {
  suggestions: FollowSuggestion[]
  // Which of these the viewer follows *now*. null signed out: no pills at all.
  // See DiscoveryRail.
  following: ReadonlySet<string> | null
  onFollowingChange: (did: string, following: boolean) => void
}) {
  const [closed, setClosed] = useState(false)
  if (closed) return null
  return (
    <section aria-label="Follow suggestions" className="flex flex-col gap-3">
      <div className="flex items-center gap-4">
        <h2 className={COLUMN_TITLE}>Follow Suggestions</h2>
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={() => setClosed(true)}
          className="ml-auto text-muted-foreground"
          aria-label="Hide follow suggestions"
        >
          <XIcon aria-hidden />
        </Button>
      </div>
      <Card className={RAIL_PANEL}>
        <CardContent>
          <ul className="flex flex-col gap-6">
            {suggestions.map((suggestion) => {
              const label = suggestionLabel(suggestion)
              return (
                <li key={suggestion.did} className="flex items-center gap-4">
                  {/* Decorative: the name beside it says who this is. The
                      fallback keeps a dead image from shifting this row's name
                      out of line with the others. */}
                  <Avatar className="size-12">
                    <AvatarImage
                      src={suggestion.avatar ?? undefined}
                      alt=""
                      loading="lazy"
                      className="object-cover"
                    />
                    <AvatarFallback aria-hidden className="font-bold">
                      {label.charAt(0).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  {/* `min-w-0` or a long venue name is a flex item whose
                      automatic minimum size is its own text, and it pushes the
                      button out of the track. */}
                  <div className="flex min-w-0 flex-1 flex-col text-base leading-tight font-bold">
                    <div className="flex min-w-0 items-center gap-2">
                      <Link
                        to="/venues/$did"
                        params={{ did: suggestion.did }}
                        className="truncate hover:underline"
                      >
                        {label}
                      </Link>
                      {/* Every row holds a venue sidecar: that is what makes
                          it a suggestion. */}
                      <VerifiedTick name={label} className="size-3" />
                    </div>
                    {suggestion.city ? (
                      <span className="truncate text-muted-foreground">
                        {suggestion.city}
                      </span>
                    ) : null}
                  </div>
                  {following ? (
                    <FollowButton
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
        </CardContent>
        {/* The frames' "see all suggestions". /welcome is where the full
            packs live — the same venues, grouped by theme, with a follow-all
            on each — so this is a link to it rather than a second screen. */}
        <CardFooter className="justify-center">
          <Button variant="link" asChild className="text-foreground">
            <Link to="/welcome">see all suggestions</Link>
          </Button>
        </CardFooter>
      </Card>
    </section>
  )
}

// The frames' "Genres, Artforms & Topics" chip cloud. Published tags rather
// than a fixed taxonomy: see DiscoveryRail's `topics` for whose. (The heading names three kinds of thing; atproto
// calendar records carry one undifferentiated tag list, so one cloud is all
// there is to draw. See atproto-record-tags-standard.)
function TopicCloud({
  children,
  footer,
}: {
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <section
      aria-label="Genres, artforms and topics"
      className="flex flex-col gap-3"
    >
      <h2 className={COLUMN_TITLE}>Genres, Artforms &amp; Topics</h2>
      <div className="flex flex-wrap gap-1.5">{children}</div>
      {footer}
    </section>
  )
}
