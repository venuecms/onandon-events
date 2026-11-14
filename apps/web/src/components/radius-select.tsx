import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '#/components/ui/select'
import {
  RADIUS_OPTIONS,
  effectiveRadiusKm,
  explicitRadiusKm,
  hasGeoCoords,
} from '#/lib/events/filter'
import { useTranslate } from '#/lib/i18n/context'
import type { EventFilters } from '#/lib/events/types'

// The search radius, sitting in the header beside the location it sizes
// (VEN-1047 follow-up). Offered only while coordinates are in force: a bare
// city label, or no location at all, gives a radius nothing to size.
//
// Its own module rather than a block inside CityFilter so the control can be
// exercised without a router or a query client — VEN-1057 was a positioning
// bug in exactly this select, and nothing covered it.
export function RadiusSelect({
  search,
  onChange,
}: {
  search: EventFilters
  onChange: (km: number) => void
}) {
  const t = useTranslate()
  if (!hasGeoCoords(search)) return null

  // The display value goes through effectiveRadiusKm so a missing or
  // nonsensical ?radius= labels the circle actually searched.
  const radiusKm = effectiveRadiusKm(search)

  return (
    <Select
      // Controlled by the *explicit* radius, empty when only the default is in
      // force: Radix fires onValueChange only when the value differs, so
      // controlling with effectiveRadiusKm made "pick the default on purpose"
      // a silent no-op — the one choice that must be written so it survives
      // the default later changing. Empty also keeps the item checkmarks
      // honest: nothing is ticked until the viewer has actually chosen. The
      // trigger renders its own label, so the displayed radius is still the
      // effective one either way.
      value={String(explicitRadiusKm(search) ?? '')}
      onValueChange={(radius) => onChange(Number(radius))}
    >
      <SelectTrigger
        aria-label={t('filters.radiusLabel', { radius: radiusKm })}
        size="sm"
        // Restyled to sit in the header row like the location trigger beside
        // it: borderless, the row's own type size, no field chrome. The last
        // three are the VEN-1057 part of that — SelectTrigger dims itself for
        // a form field, in three places, and every one of them read here as a
        // disabled control sitting next to a live one. An empty value models
        // "hasn't chosen yet" rather than "nothing to show", so the
        // placeholder grey is wrong; and the chevron is dimmed twice over, by
        // half-opacity and by the muted icon colour, while the location
        // trigger's own chevron is full-strength ink.
        className="h-auto gap-1 rounded-lg border-none bg-transparent p-1 text-sm font-medium shadow-none data-[placeholder]:text-foreground [&_svg]:opacity-100 [&_svg:not([class*='text-'])]:text-current dark:bg-transparent dark:hover:bg-transparent"
      >
        {/* One flex item holding the whole label, with the unit inline
            inside it. Not two items: the trigger's `gap-1` would then be
            what separates them, which is a hair wider than the word space it
            replaced and visibly retouches a control nobody asked to move.
            Inside, the space belongs to the hidden element, so it leaves
            with it rather than hanging off the number on a phone. */}
        <span>
          {radiusKm}
          {/* Desktop only (VEN-1085 follow-up): on a phone this sits in a
              header row beside a location label already truncated to 6rem,
              and the unit is the one word in it that the number before it
              implies. Dropped from the label alone — the accessible name
              above still says km, because a screen reader has no width to
              run out of and "Search radius: 100" is a count of something
              rather than a distance. */}
          <span className="hidden sm:inline"> km</span>
        </span>
      </SelectTrigger>
      {/* Popper, not SelectContent's default item-aligned (VEN-1057).
          Item-aligned lays the list over the trigger by measuring the
          SelectValue node and the selected item; this trigger renders its own
          label instead of a SelectValue, and has no selection until the
          viewer makes one, so Radix found neither and skipped positioning
          altogether — leaving the list `position: fixed` with no offsets, in
          the bottom-left corner of the viewport. Popper anchors off the
          trigger and needs neither. */}
      <SelectContent position="popper" align="end">
        {RADIUS_OPTIONS.map((r) => (
          <SelectItem key={r} value={String(r)}>
            {t('filters.radiusOption', { radius: r })}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
