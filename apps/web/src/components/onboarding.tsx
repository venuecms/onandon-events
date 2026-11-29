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

// Nothing renders until mount: SSR has no localStorage, and a guess would flash
// or shift.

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

// To /events, not the /search alias, which redirects.
export function FollowNothingNote({ className }: { className?: string }) {
  const t = useTranslate()
  return (
    <p className={cn('text-sm text-muted-foreground', className)}>
      {/* Split at the <Link>: clause order around it differs by language. */}
      {t('onboarding.followNothingBefore')}{' '}
      <Link to="/events" className="underline underline-offset-4">
        {t('onboarding.followNothingLink')}
      </Link>{' '}
      {t('onboarding.followNothingAfter')}.
    </p>
  )
}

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
