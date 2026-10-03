import { formatDateLine, formatTimeRange, tagChipClass } from '#/lib/display'
import { cn } from '#/lib/utils'

// Small shared pieces of the App View v0 event anatomy, used by both the
// card and the detail page so the chip and date-line styling cannot drift.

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
  const dateLine = formatDateLine(startsAt, timeZone)
  if (!dateLine) return null
  const timeRange = formatTimeRange(startsAt, endsAt, timeZone)
  return (
    <p
      className={cn(
        'font-medium uppercase tracking-[0.08em] text-foreground/70',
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

export function TagChip({ tag }: { tag: string }) {
  return (
    <span
      className={cn(
        'rounded-sm px-1.5 py-0.5 text-[11px] font-semibold',
        tagChipClass(tag),
      )}
    >
      {tag}
    </span>
  )
}

export function ArtistChip({ name }: { name: string }) {
  return (
    <span className="rounded-sm bg-black/55 px-1.5 py-0.5 text-[11px] font-medium text-white/90">
      {name}
    </span>
  )
}
