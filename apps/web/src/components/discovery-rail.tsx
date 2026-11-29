import { useCallback, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { TagChipLink } from '#/components/event-chrome'
import { TopicChips, TopicCloud } from '#/components/topic-cloud'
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
  COLUMN_TITLE_GAP,
  DISCOVERY_RAIL_ASIDE,
  DISCOVERY_RAIL_MEDIA,
  RAIL_PANEL,
} from '#/lib/layout'
import { RAIL_TOPIC_PAGE } from '#/lib/curation/feed'
import { patchFollowedVenues } from '#/lib/curation/queries'
import { railRegion, readRegion } from '#/lib/onboarding/first-run'
import {
  discoveryQuery,
  followSuggestionsQuery,
} from '#/lib/onboarding/queries'
import {
  suggestionLabel,
  visibleSuggestions,
} from '#/lib/onboarding/suggestions'
import { useMediaQuery } from '#/lib/use-media-query'
import { useFirstKnown, useOnceOnScreen } from '#/lib/use-once-on-screen'
import type { FollowSuggestion } from '#/lib/onboarding/suggestions'
import { useTranslate } from '#/lib/i18n/context'

// The third column of For You: Follow Suggestions over a chip cloud. It fetches
// for itself after mount rather than joining the landing page's loader: the
// rail is `hidden xl:flex`, so below 1280px it must cost nothing at all, and
// DISCOVERY_RAIL_MEDIA is what makes that true of the fetches too. It also
// never reports a failure. A rail that cannot be loaded renders as no rail: the
// page beside it is complete without it, and "suggestions couldn't be loaded"
// is an apology for something nobody asked for.

const NO_DIDS: ReadonlySet<string> = new Set()
const NO_FOLLOWS: readonly string[] = []

/** Whose the payload is, and whether it is in hand. See `suggestionsRead`. */
export type AccountHalf = 'none' | 'ready' | 'outstanding' | 'unread'

/**
 * Which of those four this render is in.
 *
 * A payload that merely arrived is not the question: the viewer half degrades
 * to `signedIn: false` rather than failing, and an entry keyed for one account
 * can outlive a switch in another tab — both answer for somebody else while
 * reporting as fetched. Agreeing with the session about who is looking is the
 * same test `worthKeeping` applies before caching one.
 *
 * A read that failed is `unread` rather than a wait: this rail reports no
 * failure, and a skeleton left up is a failure report that never resolves.
 */
export function accountHalfOf(read: {
  readonly viewerDid: string | null
  readonly payload: { readonly signedIn: boolean } | undefined
  /** Whether the read has settled, an error included. */
  readonly fetched: boolean
  readonly fetching: boolean
}): AccountHalf {
  if (read.viewerDid === null) return 'none'
  if (read.payload?.signedIn === true) return 'ready'
  if (read.payload === undefined && (!read.fetched || read.fetching)) {
    return 'outstanding'
  }
  return 'unread'
}

/**
 * Whether a row may carry a Follow pill, and whether a skeleton should leave
 * room for one.
 *
 * A pill needs this viewer's follow list, or it offers Follow for a venue they
 * already follow and takes the row away when pressed. There are two sources
 * and either will do: the page's own feed payload, handed in by a caller that
 * has one, or the account half of the rail's payload. Signed out there is no
 * list and nothing to press — the write would be refused.
 *
 * The skeleton reserves on the expectation rather than the fact, because the
 * fact arrives with the rows: a signed-in viewer gets pills unless the only
 * source left has already failed. Reserving wrongly either way snaps every
 * name narrower or wider the moment the rows land.
 */
export function pillState(read: {
  readonly viewerDid: string | null
  readonly followsGiven: boolean
  readonly accountHalf: AccountHalf
}): { readonly pills: boolean; readonly reserve: boolean } {
  if (read.viewerDid === null) return { pills: false, reserve: false }
  const pills = read.followsGiven || read.accountHalf === 'ready'
  return { pills, reserve: pills || read.accountHalf === 'outstanding' }
}

/**
 * What the suggestions panel has, and whether more is coming. Separate from the
 * component because both halves fail in ways a render never shows: a disabled
 * query still serves whatever sits in its key, so a rail waiting on the
 * account's half of the payload would paint the cached rows and then replace
 * them — the swap the wait exists to prevent — and a wait that does not count
 * as pending collapses the panel to nothing before the skeleton appears.
 */
export function suggestionsRead<T>(read: {
  readonly cached: T | undefined
  readonly fetching: boolean
  readonly enabled: boolean
  readonly waitingOnViewport: boolean
  /**
   * The viewer's own half of the payload — the region the rows are ranked by
   * and the follow list subtracted from them. `none` signed out, where there
   * is no such half; `outstanding` while it is on its way; `unread` once it
   * has answered for somebody else or not at all, which is a payload this
   * viewer's follows cannot be read out of.
   */
  readonly accountHalf: AccountHalf
}): { readonly candidates: T | undefined; readonly pending: boolean } {
  const waiting = read.enabled && read.accountHalf === 'outstanding'
  const candidates = waiting ? undefined : read.cached
  return {
    candidates,
    pending:
      candidates === undefined &&
      (read.waitingOnViewport || waiting || (read.enabled && read.fetching)),
  }
}

// The cloud as the personal feed drives it: that feed's own tags, selecting
// filters on the page the rail is beside.
export type RailTopics = {
  tags: string[]
  activeTags: string[]
  onToggle: (tag: string) => void
}

export function DiscoveryRail({
  // It keys the cached payload — which carries this viewer's follow list and
  // would otherwise outlive a logout — and says whether the rows carry a follow
  // pill at all. Signed out they do not: a pill could only report a refused
  // write.
  viewerDid,
  // The viewer's follows as the *feed* knows them, so a venue followed during
  // onboarding is not offered again. The discovery payload carries its own copy
  // and the two are unioned: that one is the account's state at fetch time,
  // this one is the tab's state now, and neither is a superset of the other.
  // Absent — not empty — on a page with no feed payload to take it from, and
  // the difference decides whether a row may carry a pill (`pillState`).
  followedDids,
  // Absent signed out, where there is no feed to take tags from: the cloud is
  // then the index's top tags, linking on to All Events.
  topics,
}: {
  viewerDid: string | null
  followedDids?: readonly string[]
  topics?: RailTopics
}) {
  const queryClient = useQueryClient()
  // The gate that makes "costs nothing below xl" true rather than a comment:
  // `hidden xl:flex` stops the rail being *painted*, not mounted. `false` when
  // the viewport cannot be observed, the opposite of the activity column's
  // guess — that column is the whole signed-out page, where this is a third
  // one.
  const onScreen = useMediaQuery(DISCOVERY_RAIL_MEDIA, false)
  // Latched, like the activity column's gate: without it, dragging a window
  // across 1280px re-pays a 1000-event scan and an appview fan-out on every
  // crossing.
  const screened = useOnceOnScreen(onScreen)
  const enabled = screened === true
  const {
    data,
    fetchStatus: topicsFetch,
    isFetched: discoveryFetched,
  } = useQuery({
    ...discoveryQuery(viewerDid),
    enabled,
  })
  // The device first: it is the region picked most recently here. Read once per
  // mount, so the rows cannot move under the viewer.
  const [deviceRegion] = useState(() => readRegion())
  // The account's copy covers the device that has never picked one — a viewer
  // who onboarded in another browser. Only *that* viewer's read waits for the
  // payload before it starts: asking everyone to would serialize two reads for
  // the viewers whose device already answers. Painting is gated further down,
  // which is a different question from what to fetch.
  const regionOutstanding =
    deviceRegion === null && viewerDid !== null && !discoveryFetched
  // Latched for the same reason the device's copy is read once, and keyed by
  // the viewer so a sign-out does not keep the previous account's: the payload
  // degrades its viewer half to `prefs: null` rather than failing, so a refetch
  // that lost the account's region would re-key the read below and swap the
  // rows the viewer is reading for the global ranking.
  const region = useFirstKnown(
    railRegion(deviceRegion, data?.prefs ?? null),
    viewerDid,
  )
  const { data: cachedCandidates, fetchStatus: suggestionsFetch } = useQuery({
    ...followSuggestionsQuery(region),
    enabled: enabled && !regionOutstanding,
  })

  // Per panel, since the two reads land separately. `fetchStatus` rather than
  // `data === undefined` alone, because this rail reports no failure by design:
  // a failed read falls through to "no rail", and an unknown viewport counts as
  // waiting rather than blanking for a painted frame.
  const waitingOnViewport = screened === null
  // Waiting on the viewer's own half costs no requests: both reads start
  // together, and this only holds the paint until the slower one lands.
  const accountHalf = accountHalfOf({
    viewerDid,
    payload: data,
    fetched: discoveryFetched,
    fetching: topicsFetch !== 'idle',
  })
  const { pills, reserve: reservePill } = pillState({
    viewerDid,
    // The prop's presence, not its length: a signed-in viewer who follows
    // nothing has an empty list, and that is an answer — the event page, which
    // passes none at all, is the case with no answer yet.
    followsGiven: followedDids !== undefined,
    accountHalf,
  })
  const { candidates, pending: suggestionsPending } = suggestionsRead({
    cached: cachedCandidates,
    fetching: suggestionsFetch !== 'idle',
    enabled,
    waitingOnViewport,
    accountHalf,
  })

  // Venues followed or unfollowed from this rail's own pills. See below.
  const [usedHere, setUsedHere] = useState<ReadonlySet<string>>(NO_DIDS)

  // The same write the feed's cards make, through the same helper: a follow
  // from either surface has to reach both cached payloads, or the other keeps
  // offering the venue for the rest of its window.
  const onFollowingChange = useCallback(
    (did: string, following: boolean) => {
      setUsedHere((used) => (used.has(did) ? used : new Set(used).add(did)))
      patchFollowedVenues(queryClient, viewerDid, [did], following)
    },
    [queryClient, viewerDid],
  )

  // The "already followed" set moves while the rail is on screen, including
  // under its own clicks, since a pill here patches the feed payload. So the
  // set alone would take a row out from under the click that made it, and
  // `usedHere` holds it in place: a row that vanished could not be undone, and
  // the rest would jump. A venue followed any other way is not in `usedHere`
  // and does drop out — it is no longer a suggestion, and the read sends more
  // rows than are shown.
  const live = useMemo(
    () =>
      new Set([...(followedDids ?? NO_FOLLOWS), ...(data?.followedDids ?? [])]),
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

  // The same two gates for the cloud, which has no region to wait for.
  const topicsPending =
    !topics &&
    data === undefined &&
    (waitingOnViewport || (enabled && topicsFetch !== 'idle'))

  // Assembled in statements rather than nested ternaries in the JSX: each panel
  // has three states and the reason for each needs a comment, which prettier
  // rewrites into nonsense inside a conditional expression.
  let suggestionsPanel = null
  if (suggestionsPending) {
    // `follows` for the same reason the rows take `following`: signed out there
    // is no pill, and reserving one would snap every name narrower when the
    // rows land.
    suggestionsPanel = <FollowSuggestionsSkeleton follows={reservePill} />
  } else if (suggestions.length > 0) {
    suggestionsPanel = (
      <FollowSuggestions
        suggestions={suggestions}
        following={pills ? live : null}
        onFollowingChange={onFollowingChange}
      />
    )
  }

  let topicCloud = null
  if (topicsPending) {
    topicCloud = <TopicCloudSkeleton />
  } else if (hasTopics) {
    // The feed's own tags where there is a feed, selecting filters on the page
    // beside the rail; the index's top tags otherwise, linking on to All
    // Events.
    topicCloud = topics ? (
      <TopicChips
        tags={topics.tags}
        activeTags={topics.activeTags}
        page={RAIL_TOPIC_PAGE}
        onToggle={topics.onToggle}
      />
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
  // over nothing is worse than no rail.
  if (suggestionsPanel === null && topicCloud === null) return null

  return (
    // `xl:`, matching LANDING_COLUMNS' third track exactly: a rail painted at a
    // width the grid has no column for would land under the feed as a
    // full-width block.
    <aside className={DISCOVERY_RAIL_ASIDE}>
      {suggestionsPanel}
      {topicCloud}
    </aside>
  )
}

// Not closable, where the frames drew a ✕ on it: nothing brought the panel
// back, so a dismissal retired the app's only discovery surface until the next
// mount of a column the viewer has no way to remount on purpose.
function FollowSuggestions({
  suggestions,
  following,
  onFollowingChange,
}: {
  suggestions: FollowSuggestion[]
  // Which of these the viewer follows *now*. null signed out: no pills at all.
  following: ReadonlySet<string> | null
  onFollowingChange: (did: string, following: boolean) => void
}) {
  const t = useTranslate()
  return (
    <section
      aria-label={t('discovery.followSuggestionsLabel')}
      className={`flex flex-col ${COLUMN_TITLE_GAP}`}
    >
      <h2 className={COLUMN_TITLE}>{t('discovery.followSuggestions')}</h2>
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
                      {/* Every row holds a venue sidecar: that is what makes it
                          a suggestion. */}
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
                      // A rail row *is* a publisher — loadVenueLabels titles it
                      // from the repo — so the name beside it is the right
                      // subject, unlike on a card.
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
        {/* The frames' "see all suggestions". /welcome is where the full packs
            live — the same venues, grouped by theme — so this links to it
            rather than a second screen. */}
        <CardFooter className="justify-center">
          <Button variant="link" asChild className="text-foreground">
            <Link to="/welcome">{t('discovery.seeAllSuggestions')}</Link>
          </Button>
        </CardFooter>
      </Card>
    </section>
  )
}
