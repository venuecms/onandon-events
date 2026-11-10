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
import { toggleTag } from '#/lib/events/filter'
import { cn } from '#/lib/utils'
import type { EventFilters } from '#/lib/events/types'
import { useTranslate } from '#/lib/i18n/context'

// The nudge and the chips read localStorage, so they render nothing until
// after mount — SSR has no storage, and painting a guess first would either
// flash the nudge at onboarded viewers or shift the layout when chips appear.
// FollowNothingNote below is handed its answer and so has no such wait.

// First-run entry point into /welcome, shown on the main feed until the
// viewer finishes onboarding or dismisses it (both set the same flag — a
// dismissal is an answer, not a snooze).
export function WelcomeNudge() {
  const t = useTranslate()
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
        <p className="font-medium">{t('onboarding.newHere')}</p>
        <p className="text-sm text-muted-foreground">{t('onboarding.nudge')}</p>
      </div>
      <Button className="shrink-0" asChild>
        <Link to="/welcome">{t('common.getStarted')}</Link>
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0"
        onClick={dismiss}
        aria-label={t('onboarding.dismiss')}
      >
        <XIcon className="size-4" aria-hidden />
      </Button>
    </div>
  )
}

// What For You says to a signed-in viewer who follows nobody (VEN-1098). The
// landing gate used to send them to /welcome instead, which meant a logged-in
// viewer with an empty follow list never reached the page the app opens on —
// so the feed keeps them and tells them what it is missing.
//
// Reads nothing, unlike the two components around it: the follow list is on the
// viewer's own payload, so the caller knows the answer and this is the sentence.
// That keeps it out of the after-mount dance above — whenever the feed it belongs
// to is server-rendered, so is this. (For a viewer with a stored location that is
// never, because the feed is read under filters the server cannot know; what this
// avoids is a second, independent wait on top of the feed's.)
//
// To /events, which is the search page (it is "Search" in both nav rows), and
// not the /search alias: that one redirects, pushing a history entry the
// redirect then replaces. From a result, the organization's own page is where
// the Follow button is.
export function FollowNothingNote({ className }: { className?: string }) {
  const t = useTranslate()
  return (
    <p className={cn('text-sm text-muted-foreground', className)}>
      {/* One sentence across three entries, split where the <Link> sits in its
          middle — the same shape the feed's other linked sentences use, because
          a placeholder can only carry a string and the clause order around a
          link is not the same in every language. */}
      {t('onboarding.followNothingBefore')}{' '}
      <Link to="/events" className="underline underline-offset-4">
        {t('onboarding.followNothingLink')}
      </Link>{' '}
      {t('onboarding.followNothingAfter')}.
    </p>
  )
}

// The interests chosen during onboarding, as one-tap tag filters on the
// feed: tapping one adds it to the tags selected, tapping it again removes it.
export function InterestChips({
  tag,
  onApply,
}: {
  tag?: string[]
  onApply: (patch: Partial<EventFilters>) => void
}) {
  const t = useTranslate()
  const [interests, setInterests] = useState<string[]>([])
  useEffect(() => {
    setInterests(readInterests())
  }, [])
  if (interests.length === 0) return null
  // `tag` already went through the route's normalizer (trimmed, sentinel
  // stripped), and interests share the tagKey identity rule with the
  // welcome picker.
  const activeKeys = new Set((tag ?? []).map(tagKey))

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground">
        {t('onboarding.yourInterests')}
      </span>
      {interests.map((interest) => (
        <TagChipButton
          key={interest}
          tag={interest}
          active={activeKeys.has(tagKey(interest))}
          onClick={() => onApply({ tag: toggleTag(tag, interest) })}
        />
      ))}
    </div>
  )
}
