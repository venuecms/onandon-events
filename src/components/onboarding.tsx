import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { SparklesIcon, XIcon } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { TagChipButton } from '#/components/event-chrome'
import {
  isOnboarded,
  markOnboarded,
  readInterests,
  tagKey,
} from '#/lib/onboarding/first-run'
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
