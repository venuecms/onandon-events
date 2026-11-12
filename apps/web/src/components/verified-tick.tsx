import { CircleCheck } from 'lucide-react'
import { cn } from '#/lib/utils'
import { useTranslate } from '#/lib/i18n/context'

/**
 * The blue tick beside a venue name (VEN-1032) — the Riso-Style frames draw
 * it on every card's venue line and on every row of the follow rail.
 *
 * What it claims is narrow and worth being exact about: this repo wrote a
 * `com.venuecms.venue.profile` record with its own key, so the account is
 * presenting itself as a venue (VEN-833). It is *not* "the index knows this
 * publisher" — since network discovery most publishers are repos the relay
 * turned up, and a tick on all of them would mean nothing — and it is not
 * an identity check anyone performed. See claimedVenueDids.
 *
 * Filled disc with the check knocked out of it, rather than lucide's
 * default outline: the frames draw a solid mark, and at 14px an outlined
 * tick on a photo is a smudge. `fill` takes the blue and `stroke` the
 * paper, so the circle's own outline disappears into the fill and only the
 * check reads — which is why this is one icon and not a composed badge.
 */
export function VerifiedTick({
  // Who the tick is about. The accessible name has to name them: a row of
  // cards each announcing a bare "Verified" tells a reader nothing about
  // which venue it belonged to.
  name,
  className,
}: {
  name: string
  className?: string
}) {
  const t = useTranslate()
  return (
    <CircleCheck
      // Not aria-hidden, and not a sibling <span className="sr-only">: the
      // tick is the only thing on the line carrying this fact, so dropping
      // it from the accessibility tree would drop the claim entirely.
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
