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

// Fetches for itself after mount so below xl it costs nothing (DISCOVERY_RAIL_MEDIA). It never reports a
// failure: a rail that cannot load renders as no rail.

const NO_DIDS: ReadonlySet<string> = new Set()
const NO_FOLLOWS: readonly string[] = []

export type AccountHalf = 'none' | 'ready' | 'outstanding' | 'unread'

/**
 * A payload that merely arrived is not enough: the viewer half degrades to `signedIn: false` and a cached entry can
 * outlive an account switch, both answering for somebody else. A failed read is `unread`, not a wait.
 */
export function accountHalfOf(read: {
  readonly viewerDid: string | null
  readonly payload: { readonly signedIn: boolean } | undefined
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
 * A pill needs this viewer's follow list (handed in, or the payload's account half), or it offers Follow for a
 * venue already followed. The skeleton reserves on the expectation, since the fact arrives with the rows.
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
 * Separate from the component because a disabled query still serves its cached key (paint-then-replace), and a
 * wait not counted as pending collapses the panel before the skeleton appears.
 */
export function suggestionsRead<T>(read: {
  readonly cached: T | undefined
  readonly fetching: boolean
  readonly enabled: boolean
  readonly waitingOnViewport: boolean
  /** `unread` once it has answered for somebody else or not at all. */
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

export type RailTopics = {
  tags: string[]
  activeTags: string[]
  onToggle: (tag: string) => void
}

export function DiscoveryRail({
  // Keys the cached payload, which carries the follow list and would otherwise outlive a logout.
  viewerDid,
  // Unioned with the payload's copy: neither is a superset. Absent (not empty) means no answer, which `pillState`
  // reads.
  followedDids,
  topics,
}: {
  viewerDid: string | null
  followedDids?: readonly string[]
  topics?: RailTopics
}) {
  const queryClient = useQueryClient()
  // `hidden xl:flex` stops painting, not mounting; this gate stops the fetches.
  const onScreen = useMediaQuery(DISCOVERY_RAIL_MEDIA, false)
  // Latched: otherwise each 1280px crossing re-pays a 1000-event scan and an appview fan-out.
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
  // Read once per mount, so the rows cannot move under the viewer.
  const [deviceRegion] = useState(() => readRegion())
  // Only a viewer whose device has no region waits for the payload before fetching.
  const regionOutstanding =
    deviceRegion === null && viewerDid !== null && !discoveryFetched
  // Latched and keyed by viewer: the payload degrades to `prefs: null`, and losing the region would swap the rows
  // for the global ranking.
  const region = useFirstKnown(
    railRegion(deviceRegion, data?.prefs ?? null),
    viewerDid,
  )
  const { data: cachedCandidates, fetchStatus: suggestionsFetch } = useQuery({
    ...followSuggestionsQuery(region),
    enabled: enabled && !regionOutstanding,
  })

  // An unknown viewport counts as waiting rather than blanking for a painted frame.
  const waitingOnViewport = screened === null
  const accountHalf = accountHalfOf({
    viewerDid,
    payload: data,
    fetched: discoveryFetched,
    fetching: topicsFetch !== 'idle',
  })
  const { pills, reserve: reservePill } = pillState({
    viewerDid,
    // Presence, not length: an empty list is an answer.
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

  const [usedHere, setUsedHere] = useState<ReadonlySet<string>>(NO_DIDS)

  // Through the shared helper so a follow reaches both cached payloads.
  const onFollowingChange = useCallback(
    (did: string, following: boolean) => {
      setUsedHere((used) => (used.has(did) ? used : new Set(used).add(did)))
      patchFollowedVenues(queryClient, viewerDid, [did], following)
    },
    [queryClient, viewerDid],
  )

  // The followed set moves under this rail's own clicks; `usedHere` keeps those rows in place so they can be undone.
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

  const topicsPending =
    !topics &&
    data === undefined &&
    (waitingOnViewport || (enabled && topicsFetch !== 'idle'))

  let suggestionsPanel = null
  if (suggestionsPending) {
    // Signed out there is no pill, and reserving one would snap every name narrower.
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

  // A heading over nothing is worse than no rail.
  if (suggestionsPanel === null && topicCloud === null) return null

  return (
    // `xl:` must match LANDING_COLUMNS' third track, or the rail lands under the feed full-width.
    <aside className={DISCOVERY_RAIL_ASIDE}>
      {suggestionsPanel}
      {topicCloud}
    </aside>
  )
}

function FollowSuggestions({
  suggestions,
  following,
  onFollowingChange,
}: {
  suggestions: FollowSuggestion[]
  // null signed out: no pills.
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
                  {/* The fallback keeps a dead image from shifting this row's name out of line. */}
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
                  {/* `min-w-0`, or a long name's minimum size pushes the button out of the track. */}
                  <div className="flex min-w-0 flex-1 flex-col text-base leading-tight font-bold">
                    <div className="flex min-w-0 items-center gap-2">
                      <Link
                        to="/venues/$did"
                        params={{ did: suggestion.did }}
                        className="truncate hover:underline"
                      >
                        {label}
                      </Link>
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
                      // A rail row is a publisher, so its name is the right subject, unlike on a card.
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
        <CardFooter className="justify-center">
          <Button variant="link" asChild className="text-foreground">
            <Link to="/welcome">{t('discovery.seeAllSuggestions')}</Link>
          </Button>
        </CardFooter>
      </Card>
    </section>
  )
}
