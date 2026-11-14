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

// Small shared pieces of the App View v0 event anatomy, used by both the
// card and the detail page so the chip and date-line styling cannot drift.

// The frames' red annotation arrow leading the lineup's links and the facts
// row's columns on the event page (VEN-1044) — Lucide's ArrowDownRight, which
// is the stroke the frames draw, where the first pass used the ↘ text glyph.
// One element for the one mark: its colour is the fixed --highlight red,
// never the viewer's ink (a drift the first pass already had to fix once),
// and it is decoration a screen reader must not announce. theme.test.ts walks
// every ArrowDownRight for the text-highlight class; no className prop on
// purpose — a caller's class could silently merge text-highlight away where
// that walk cannot see it. size-[1em] so the mark tracks the type size
// beside it, the way the glyph did; the translate drops it toward the
// x-height band the glyph held, since a baseline-aligned SVG sits with its
// whole box above the baseline.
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
        'rounded-chip px-1.5 py-0.5 text-[11px] font-normal wrap-anywhere',
        tagChipClass(tag),
      )}
    >
      {tag}
    </span>
  )
}

// The same chip as a link into a feed filtered by that tag: All Events by
// default, or For You from a card in that feed, so a chip narrows the feed it
// was clicked in. A link and not a TagChipButton: this is navigation, where the
// picker's chips are a selection that stays on the page, and a button that
// navigates is one a viewer cannot open in a new tab.
//
// `relative` because a card's title link stretches over the whole card through
// an `::after`: a positioned element later in the DOM paints above it, so the
// chip takes its own click. No z-index, which EventCard rules out (see there).
//
// `tag` is a search param, not a path segment, so the router serializes it
// and nothing here has to encode it. It joins whichever tags that feed is
// already filtered by, or leaves them if it's one.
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
      className={cn(
        'relative rounded-chip px-1.5 py-0.5 text-[11px] font-normal wrap-anywhere transition hover:opacity-80',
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
        // `cursor-pointer` because this chip is the same affordance as
        // TagChipLink and has to feel like it (VEN-1046): the linked chip is
        // an anchor and gets the finger for free, where Tailwind v4's
        // Preflight hands a `button` the plain arrow. The disabled rule below
        // is in this same `cn` call, so it wins the cascade over this one.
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
