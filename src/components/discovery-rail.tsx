import { useCallback, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { TagChipButton, TagChipLink } from '#/components/event-chrome'
import { Avatar, AvatarFallback, AvatarImage } from '#/components/ui/avatar'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardFooter } from '#/components/ui/card'
import {
  FollowSuggestionsSkeleton,
  TopicCloudSkeleton,
} from '#/components/skeletons'
import { FollowButton } from '#/components/venue-actions'
import { VerifiedTick } from '#/components/verified-tick'
import {
  COLUMN_TITLE,
  DISCOVERY_RAIL_ASIDE,
  DISCOVERY_RAIL_MEDIA,
  RAIL_PANEL,
} from '#/lib/layout'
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
import { useOnceOnScreen } from '#/lib/use-once-on-screen'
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
  // rows carry a follow pill at all. Signed out they do not: a pill could
  // only report a write that is going to be refused, and the venue name
  // beside it already links to a page whose follow control explains that.
  viewerDid,
  // The viewer's follows as the *feed* knows them, so a venue followed
  // during onboarding — or from this rail a moment ago — is not offered here
  // again; both writes reach that payload through patchFollowedVenues. The
  // discovery payload carries its own copy too, and the two are unioned
  // rather than one chosen: that one is the account's state at fetch time,
  // this one is the tab's state now, and neither is a superset of the other.
  // Optional, with a hoisted
  // empty default, because pages without a feed payload (the signed-out
  // landing, the event page) have nothing to pass — and an inline `[]`
  // there would be a new array every render under the suggestion memo.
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
  // without the latch, dragging a window back and forth across 1280px
  // re-pays a 1000-event scan and an appview label fan-out on every
  // crossing, uncapped. See useOnceOnScreen.
  const screened = useOnceOnScreen(onScreen)
  const enabled = screened === true
  const { data, fetchStatus: topicsFetch } = useQuery({
    ...discoveryQuery(viewerDid),
    enabled,
  })
  // The region this device picked. Read once per mount, since it is part of the
  // query key below and the rows must not change under the viewer. Picking a
  // region happens on /welcome, so coming back here is a new mount. Nothing is
  // painted from it until the fetch lands, so hydration has nothing to compare.
  const [region] = useState(() => readRegion())
  const { data: candidates, fetchStatus: suggestionsFetch } = useQuery({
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

  // The suggestion filter's "already followed" set, and it moves while the rail
  // is on screen — including under the rail's own clicks, since a pill here
  // patches the feed payload and that comes straight back in as `followedDids`.
  // So the set alone would take a row out from under the click that made it,
  // and `usedHere` is what holds it in place: the row stays and says Following,
  // because a row that vanished under the click could not be undone and every
  // row below it would jump.
  //
  // A venue that turns up followed any other way — the payload's fetch-time
  // copy, an onboarding pass on /welcome — is not in `usedHere` and does drop
  // out, and the next row moves up. It is an account the viewer already
  // follows, so it is no longer a suggestion; the read sends more rows than are
  // shown to cover it.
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

  // What each panel is still waiting for (VEN-1076). The rail used to paint
  // nothing at all until its reads landed, so both panels appeared from
  // nowhere — on every page that draws it, since the reads are after mount
  // behind DISCOVERY_RAIL_MEDIA and so are the whole of its first paint.
  //
  // Per panel, not per rail: the two reads land separately, and a signed-in
  // viewer's chip cloud comes off the feed payload with nothing left to wait
  // for — so one combined gate would hold a panel that is ready.
  //
  // `fetchStatus` and not `data === undefined` alone, the field
  // useActivityColumn reads for the same reason: this rail reports no failure
  // by design — a rail that cannot be loaded renders as no rail — so a read
  // that failed outright has to fall through to that rather than to a
  // placeholder nothing will ever replace. Only 'idle' means it has been
  // answered as far as it is going to be; 'paused' (offline, or a retry whose
  // backoff elapsed unfocused) is something still owed.
  //
  // A viewport that isn't known yet counts as waiting, which is the one place
  // the stand-in and the fetch gate part company. matchMedia is read in an
  // effect, so `screened` is null for the SSR pass and for the render the
  // page hydrates through — and a rail that waited for it would blank for a
  // painted frame in between ForYouSkeleton's stand-in for this track and its
  // own. The gate exists to stop the *fetch*, and this starts none: below xl
  // the aside is `hidden` outright, so the markup is bytes nobody is shown,
  // and past it the skeleton is what the column is about to hold anyway.
  // Each flag leads with its own entry being empty — not with the read being
  // unfinished, and not with the *panel* being empty, both of which are
  // different questions:
  //
  //  - A warm entry is in hand on the first render whether or not the
  //    observer is enabled, so a stand-in gated on the wait alone would hide
  //    a panel that is ready — on every return to `/` inside
  //    DISCOVERY_STALE_TIME, and on the second rail of a `/` → event-page
  //    navigation.
  //  - A background re-read — refetchOnReconnect is on — runs with the entry
  //    in hand. Gated on the fetch alone it would take a panel the viewer is
  //    reading away and give it back.
  //  - Gated on the *panel* being empty rather than the entry, the same
  //    re-read would put a six-row placeholder into a rail that had correctly
  //    resolved to no rail at all — every suggestion already followed — and
  //    then take it away again.
  //  - And keyed by viewer, so a sign-out that re-runs the loaders without
  //    unmounting (router.invalidate) empties both entries and is stood in
  //    for, rather than blanking the rail until the new reads land.
  //
  // The case this gives up is a degraded answer, which is present and empty
  // and cached at staleTime 0: the next mount re-reads it with no stand-in,
  // so a store that recovers between the two fills the rail from nowhere,
  // once. The alternatives above all cost a placeholder in a column that is
  // meant to be empty, which happens far more often than a store outage ends.
  const waitingOnViewport = screened === null
  const suggestionsPending =
    candidates === undefined &&
    (waitingOnViewport || (enabled && suggestionsFetch !== 'idle'))
  const topicsPending =
    !topics &&
    data === undefined &&
    (waitingOnViewport || (enabled && topicsFetch !== 'idle'))

  // Assembled in statements rather than nested ternaries in the JSX: each
  // panel has three states and the reason for each needs a comment, which
  // prettier rewrites into nonsense inside a conditional expression.
  let suggestionsPanel = null
  if (suggestionsPending) {
    // `follows` for the same reason the rows below take `following`: signed
    // out there is no pill, and reserving one would snap every name and city
    // in the panel narrower when the rows land.
    suggestionsPanel = (
      <FollowSuggestionsSkeleton follows={viewerDid !== null} />
    )
  } else if (suggestions.length > 0) {
    suggestionsPanel = (
      <FollowSuggestions
        suggestions={suggestions}
        following={viewerDid === null ? null : live}
        onFollowingChange={onFollowingChange}
      />
    )
  }

  let topicCloud = null
  if (topicsPending) {
    topicCloud = <TopicCloudSkeleton />
  } else if (hasTopics) {
    // The feed's own tags where there is a feed, selecting filters on the
    // page beside the rail; the index's top tags otherwise, linking on to
    // All Events.
    topicCloud = topics ? (
      <FeedTopics topics={topics} />
    ) : (
      <TopicCloud>
        {publicTags.map((tag) => (
          <TagChipLink key={tag} tag={tag} />
        ))}
      </TopicCloud>
    )
  }

  // Nothing to draw and nothing on its way: below xl, where the reads never
  // ran, and for a viewer they answered with no rows and no tags. A heading
  // over nothing is worse than no rail, which is the rule the whole component
  // is written to.
  if (suggestionsPanel === null && topicCloud === null) return null

  return (
    // `xl:`, matching LANDING_COLUMNS' third track exactly: a rail that
    // painted at a width the grid has no column for would land under the
    // feed as a full-width block. From #/lib/layout since VEN-1076, because
    // the For You skeleton reserves this track and has to hide it at the same
    // width (src/lib/layout.test.ts holds the two together).
    <aside className={DISCOVERY_RAIL_ASIDE}>
      {suggestionsPanel}
      {topicCloud}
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

// Not closable, where the frames drew a ✕ on it (VEN-1062). Nothing brought
// the panel back: the rail is `hidden xl:flex` and fetches its own rows, so a
// dismissal lasted until the next mount of a column the viewer has no way to
// remount on purpose — the app's only discovery surface retired on the
// strength of one "not these", with no control left saying so.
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
  return (
    <section aria-label="Follow suggestions" className="flex flex-col gap-3">
      <h2 className={COLUMN_TITLE}>Follow Suggestions</h2>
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
