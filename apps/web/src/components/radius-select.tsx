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

export function RadiusSelect({
  search,
  onChange,
}: {
  search: EventFilters
  onChange: (km: number) => void
}) {
  const t = useTranslate()
  if (!hasGeoCoords(search)) return null

  const radiusKm = effectiveRadiusKm(search)

  return (
    <Select
      // Controlled by the explicit radius: Radix fires onValueChange only on a change,
      // so the effective radius would make picking the default a no-op.
      value={String(explicitRadiusKm(search) ?? '')}
      onValueChange={(radius) => onChange(Number(radius))}
    >
      <SelectTrigger
        aria-label={t('filters.radiusLabel', { radius: radiusKm })}
        size="sm"
        // Overrides SelectTrigger's form-field dimming, which read as disabled
        // here.
        className="h-auto gap-1 rounded-lg border-none bg-transparent p-1 text-sm font-medium shadow-none data-[placeholder]:text-foreground [&_svg]:opacity-100 [&_svg:not([class*='text-'])]:text-current dark:bg-transparent dark:hover:bg-transparent"
      >
        {/* One flex item: the trigger's `gap-1` would widen the space before
            the unit. */}
        <span>
          {radiusKm}
          <span className="hidden sm:inline"> km</span>
        </span>
      </SelectTrigger>
      {/* Popper: item-aligned needs a SelectValue and a selected item, and
          without them leaves the list unpositioned. */}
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
