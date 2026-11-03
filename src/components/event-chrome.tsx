import { Link } from '@tanstack/react-router'
import {
  TAG_CHIP_LG_CLASS,
  formatDateLine,
  formatTimeRange,
  tagChipClass,
} from '#/lib/display'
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
        // 400 and 0.02em, not 500 and 0.08em: the frames set this line in
        // AUTHENTIC Sans 90 with Figma letterSpacing 2 — a percentage of the
        // size, so 0.2px on the 10px step. The first pass read the tracking
        // off the render and came out 4x wide.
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

// Tags are free-form text out of a record, and a chip is a flex item whose
// automatic minimum size is its longest token — so without a wrap one tag can
// push the row wider than the screen (VEN-990).
export function TagChip({ tag }: { tag: string }) {
  return (
    <span
      className={cn(
        'rounded-chip px-1.5 py-0.5 text-[11px] font-semibold wrap-anywhere',
        tagChipClass(tag),
      )}
    >
      {tag}
    </span>
  )
}

// The same chip as a link into the filtered All Events feed, for the
// discovery rail's topic cloud (VEN-1032). A link and not a TagChipButton:
// the cloud is navigation — every chip goes somewhere — where the picker's
// chips are a selection that stays on the page, and a button that navigates
// is one a viewer cannot open in a new tab.
//
// `tag` is a search param, not a path segment, so the router serializes it
// and nothing here has to encode it.
export function TagChipLink({ tag }: { tag: string }) {
  return (
    <Link
      to="/events"
      search={{ tag }}
      className={cn(
        'rounded-chip px-1.5 py-0.5 text-[11px] font-semibold wrap-anywhere transition hover:opacity-80',
        tagChipClass(tag),
      )}
    >
      {tag}
    </Link>
  )
}

// The pressable tag chip the onboarding surfaces share (interest picker on
// /welcome, interest shortcuts on the feed). One component for the same
// reason TagChip exists: the active/inactive treatment is a visual contract,
// and two copies of it would drift.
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
        'transition',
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

// Free-form, flex item — the same reasoning as TagChip, and as the lineup
// chips on the event page.
//
// `bg-foreground/80` rather than a literal: the frames sample at #383c36,
// which is exactly the ink at 80% over the mid-grey of a riso cover, so the
// token reproduces the design and keeps the chip tied to the theme.
export function ArtistChip({ name }: { name: string }) {
  return (
    <span className="rounded-chip bg-foreground/80 px-1.5 py-0.5 text-[11px] font-medium wrap-anywhere text-background">
      {name}
    </span>
  )
}
