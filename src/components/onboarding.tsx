import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { SparklesIcon, XIcon } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { TagChipButton } from '#/components/event-chrome'
import { TAG_PILL_CLASS, tagChipClass } from '#/lib/display'
import {
  isOnboarded,
  markOnboarded,
  picksSearch,
  readInterests,
  readRegion,
  tagKey,
} from '#/lib/onboarding/first-run'
import { cn } from '#/lib/utils'
import type { SavedRegion } from '#/lib/onboarding/first-run'
import type { EventFilters } from '#/lib/events/types'

// Both components read localStorage, so they render nothing until after
// mount — SSR has no storage, and painting a guess first would either flash
// the nudge at onboarded viewers or shift the layout when chips appear.

// First-run entry point into /welcome, shown on the main feed until the
// viewer finishes onboarding or dismisses it (both set the same flag — a
// dismissal is an answer, not a snooze).
export function WelcomeNudge() {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    setVisible(!isOnboarded())
  }, [])
  if (!visible) return null

  function dismiss() {
    markOnboarded()
    setVisible(false)
  }

  return (
    <div className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card p-4">
      <SparklesIcon
        className="hidden size-5 shrink-0 text-muted-foreground sm:block"
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <p className="font-medium">New here?</p>
        <p className="text-sm text-muted-foreground">
          Pick your city, your interests, and a starter pack of organizers to
          follow.
        </p>
      </div>
      <Button className="shrink-0 rounded-full" asChild>
        <Link to="/welcome">Get started</Link>
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0"
        onClick={dismiss}
        aria-label="Dismiss welcome"
      >
        <XIcon className="size-4" aria-hidden />
      </Button>
    </div>
  )
}

// The interests chosen during onboarding, as one-tap tag filters on the
// feed. Tapping the active chip clears it; the row hides while some other
// tag filter is active so it can't misreport what the feed is showing.
export function InterestChips({
  tag,
  onApply,
}: {
  tag?: string
  onApply: (patch: Partial<EventFilters>) => void
}) {
  const [interests, setInterests] = useState<string[]>([])
  useEffect(() => {
    setInterests(readInterests())
  }, [])
  if (interests.length === 0) return null
  // `tag` already went through the route's cleanParam (trimmed, sentinel
  // stripped), and interests share the tagKey identity rule with the
  // welcome picker. One derivation answers both questions (hide the row?
  // highlight which chip?) so the guard and the highlight can't drift.
  const activeKey = tag === undefined ? undefined : tagKey(tag)
  const activeInterest =
    activeKey === undefined
      ? undefined
      : interests.find((t) => tagKey(t) === activeKey)
  if (activeKey !== undefined && activeInterest === undefined) return null

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground">Your interests:</span>
      {interests.map((interest) => {
        const active = interest === activeInterest
        return (
          <TagChipButton
            key={interest}
            tag={interest}
            active={active}
            onClick={() => onApply({ tag: active ? undefined : interest })}
          />
        )
      })}
    </div>
  )
}

// The picks made during onboarding, surfaced on For You as one-tap links
// into the filtered All Events feed. For You itself is follow-based and
// takes no filter params, so without this row a signed-in viewer's region
// and interests would apply nowhere after onboarding lands them here.
// picksSearch is the same translation finish() uses, so a tap here lands on
// the same feed finishing onboarding signed-out would have.
export function SavedPicks() {
  const [region, setRegion] = useState<SavedRegion | null>(null)
  const [interests, setInterests] = useState<string[]>([])
  useEffect(() => {
    setRegion(readRegion())
    setInterests(readInterests())
  }, [])
  if (region === null && interests.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground">Your picks:</span>
      {/* Same uncapped locality, same `shrink-0 whitespace-nowrap` base as
          the city buttons on /welcome — and `size="sm"` pins h-8, which a
          wrapped label would paint straight out of, into the interest chips
          sharing this row. */}
      {region ? (
        <Button
          variant="outline"
          size="sm"
          // `py-1` because the `sm` size carries no vertical padding of its
          // own — it relies on the fixed h-8 for its breathing room, which
          // h-auto gives up, leaving a wrapped label flush to the border.
          className="rounded-full whitespace-normal shrink wrap-anywhere h-auto min-h-8 py-1"
          asChild
        >
          <Link to="/events" search={picksSearch(region)}>
            Events near {region.city ?? 'you'}
          </Link>
        </Button>
      ) : null}
      {interests.map((interest) => (
        <Link
          key={interest}
          to="/events"
          search={picksSearch(region, interest)}
          // Same chip treatment as the All Events interest row, so a tag
          // keeps its color across tabs — and its wrap, which a second copy
          // of the class string had already lost once (VEN-990).
          className={cn(
            TAG_PILL_CLASS,
            'opacity-70 transition hover:opacity-100',
            tagChipClass(interest),
          )}
        >
          {interest}
        </Link>
      ))}
    </div>
  )
}
