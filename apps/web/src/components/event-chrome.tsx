import { Link } from '@tanstack/react-router'
import { ArrowDownRight } from 'lucide-react'
import {
  TAG_CHIP_LG_CLASS,
  formatDateLine,
  formatTimeRange,
  tagChipClass,
} from '#/lib/display'
import { toggleTag } from '#/lib/events/filter'
import { useLocale } from '#/lib/i18n/context'
import { cn } from '#/lib/utils'

// theme.test.ts checks every ArrowDownRight for text-highlight; no className
// prop, so a caller can't merge it away.
export function AnnotationArrow() {
  return (
    <ArrowDownRight
      aria-hidden
      className="size-[1em] shrink-0 translate-y-[0.125em] text-highlight"
    />
  )
}

export function EventWhen({
  startsAt,
  endsAt,
  timeZone,
  className,
}: {
  startsAt: string | undefined
  endsAt: string | undefined
  timeZone: string
  className?: string
}) {
  const locale = useLocale()
  const dateLine = formatDateLine(locale, startsAt, timeZone)
  if (!dateLine) return null
  const timeRange = formatTimeRange(locale, startsAt, endsAt, timeZone)
  return (
    <p
      className={cn(
        // Figma's letterSpacing 2 is 2% of the size, hence 0.02em.
        'font-normal uppercase tracking-[0.02em] text-foreground/70',
        className,
      )}
    >
      {dateLine}
      {timeRange ? (
        <span className="ml-3 whitespace-nowrap">{timeRange}</span>
      ) : null}
    </p>
  )
}

// Free-form text: without a wrap, one long tag widens the row past the screen.
export function TagChip({ tag }: { tag: string }) {
  return (
    <span
      className={cn(
        'rounded-chip px-1.5 py-0.5 text-[11px] font-normal wrap-anywhere',
        tagChipClass(tag),
      )}
    >
      {tag}
    </span>
  )
}

// `relative` so it paints above the card's stretched title link; no z-index
// (see EventCard).
export function TagChipLink({
  tag,
  to = '/events',
}: {
  tag: string
  to?: '/' | '/events'
}) {
  return (
    <Link
      to={to}
      search={(prev: { tag?: string[] }) => ({
        tag: toggleTag(prev.tag, tag),
      })}
      // The href is built from the URL this chip sits on, so the space a
      // crawler reaches by following chips has no bound.
      rel="nofollow"
      className={cn(
        'relative rounded-chip px-1.5 py-0.5 text-[11px] font-normal wrap-anywhere transition hover:opacity-80',
        tagChipClass(tag),
      )}
    >
      {tag}
    </Link>
  )
}

export function TagChipButton({
  tag,
  active,
  disabled,
  onClick,
}: {
  tag: string
  active: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        TAG_CHIP_LG_CLASS,
        // Preflight gives a button the arrow cursor; the disabled rule later in
        // this `cn` call wins over it.
        'cursor-pointer transition',
        tagChipClass(tag),
        active
          ? 'ring-2 ring-ring ring-offset-2 ring-offset-background'
          : 'opacity-70 hover:opacity-100',
        disabled && 'cursor-not-allowed opacity-40 hover:opacity-40',
      )}
    >
      {tag}
    </button>
  )
}

export function ArtistChip({ name }: { name: string }) {
  return (
    <span className="rounded-chip bg-foreground/80 px-1.5 py-0.5 text-[11px] font-medium wrap-anywhere text-background">
      {name}
    </span>
  )
}
