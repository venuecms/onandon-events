import { CircleCheck } from 'lucide-react'
import { cn } from '#/lib/utils'
import { useTranslate } from '#/lib/i18n/context'

// Claims only that the repo wrote its own venue profile record, not any
// identity check. See claimedVenueDids.
export function VerifiedTick({
  name,
  className,
}: {
  name: string
  className?: string
}) {
  const t = useTranslate()
  return (
    <CircleCheck
      // Not aria-hidden: the tick is the only thing on the line carrying this
      // fact.
      role="img"
      aria-label={t('venue.verified', { name })}
      className={cn(
        'shrink-0 fill-verified stroke-background',
        'size-3.5',
        className,
      )}
    />
  )
}
