import { MUTED_LINK_CLASS, NAME_LINK_CLASS } from '#/lib/display'
import { useTranslate } from '#/lib/i18n/context'
import { mapHref, opensInNewTab } from '#/lib/map/links'
import { useMapPlatform } from '#/lib/use-map-platform'
import { cn } from '#/lib/utils'
import type { ReactNode } from 'react'
import type { MapTarget } from '#/lib/map/links'

// A component, not a hook: the router reuses this subtree as `target` comes and goes.
// No `target="_blank"` until the platform is known: on phones a map link opens an app.
function MapAnchor({
  destination,
  label,
  className,
  children,
}: {
  destination: MapTarget
  label: string
  className: string
  children: ReactNode
}) {
  const platform = useMapPlatform()
  const newTab = opensInNewTab(platform)
  return (
    <a
      href={mapHref(destination, platform ?? 'web')}
      target={newTab ? '_blank' : undefined}
      rel={newTab ? 'noreferrer' : undefined}
      className={className}
      aria-label={label}
    >
      {children}
    </a>
  )
}

export function MapLink({ target }: { target: MapTarget }) {
  const t = useTranslate()
  return (
    <MapAnchor
      destination={target}
      label={t('map.openInMaps', { label: target.label })}
      // `self-start`, or a flex column stretches the link across the page.
      className={cn(MUTED_LINK_CLASS, 'self-start')}
    >
      {t('map.linkLabel')}
    </MapAnchor>
  )
}

export function MapPlaceLink({
  name,
  target,
}: {
  name: string
  target: MapTarget | null
}) {
  const t = useTranslate()
  if (!target) return <span className="wrap-anywhere">{name}</span>
  return (
    <MapAnchor
      destination={target}
      // From the visible name, not `target.label`, so voice control can match
      // it.
      label={t('map.openInMaps', { label: name })}
      className={NAME_LINK_CLASS}
    >
      {name}
    </MapAnchor>
  )
}
