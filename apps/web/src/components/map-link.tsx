import { MUTED_LINK_CLASS, NAME_LINK_CLASS } from '#/lib/display'
import { useTranslate } from '#/lib/i18n/context'
import { mapHref, opensInNewTab } from '#/lib/map/links'
import { useMapPlatform } from '#/lib/use-map-platform'
import { cn } from '#/lib/utils'
import type { ReactNode } from 'react'
import type { MapTarget } from '#/lib/map/links'

// Where a map link goes and whether it opens a tab, shared by the frame's
// [ map ] link and the place name on the heading line.
//
// A component rather than a hook, so the caller with nothing to link simply
// does not render it. A hook behind that branch would read `useMapPlatform`
// on some renders and not others, and `target` does come and go under one
// instance — the router reuses this subtree across param-only navigations.
//
// The platform is null until hydration, and the two readings of that differ,
// which is why the hook reports it rather than defaulting.
//
// The destination falls back to Google Maps, a plain https link that works
// everywhere if hydration never arrives. The new tab must not: both phone
// platforms hand the navigation to an app, so a tab opened for one is a tab
// the viewer comes back to empty, and defaulting would put `target="_blank"`
// in the SSR markup every phone receives. The cost the other way is a desktop
// tap navigating in place, which Back undoes.
function MapAnchor({
  destination,
  label,
  className,
  children,
}: {
  destination: MapTarget
  // The accessible name. Each caller writes its own, because what the visible
  // text leaves unsaid differs: "[ map ]" says nothing about the place, while
  // a place name says nothing about opening a map.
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

// The small map link under an address block, as the frame writes it:
// `[ map ]`, with the brackets as the affordance (VEN-1044). The address
// above it went back to being plain text — the frame prints it plain — so
// this link is the one way off the page to a map, which is still the
// VEN-1005 point: getting directions must not mean copying the address out
// by hand.
//
// It links *out*; the page embeds no map of its own (VEN-1044 removed the
// locator tiles). The destination is the device's own map program on a
// phone, Google Maps on a desktop — see lib/map/links.ts.
export function MapLink({ target }: { target: MapTarget }) {
  const t = useTranslate()
  return (
    <MapAnchor
      destination={target}
      // "[ map ]" alone does not say whose map. The label leads with the
      // place so a screen reader and voice control hear where the link goes,
      // while the visible text stays the frame's bracket link — and nothing
      // in it is selectable address text, whose copying-by-hand is what
      // VEN-1005 exists to replace.
      label={t('map.openInMaps', { label: target.label })}
      // The muted register it shares with the page's credit link, plus
      // `self-start` so a flex column does not stretch the anchor across
      // the page width and make the blank space beside the brackets a map
      // link.
      className={cn(MUTED_LINK_CLASS, 'self-start')}
    >
      {t('map.linkLabel')}
    </MapAnchor>
  )
}

// The place on the event page's heading line, beside the date and the time
// (VEN-1055) — and a way to the same map the [ map ] link below opens, which
// is what the issue asks for: the name a reader scans to is also the route to
// directions, so the address block is no longer the only one.
//
// `name` and `target` rather than one line, because they come apart. A record
// can name a place it cannot send anyone to (a virtual event's `#uri` entry
// reduces to a bare name), and the heading falls back to the publisher's
// venue, which this record locates not at all. Both still print — a map
// search for "Jitsi" is a worse answer than no link — so the unlinked case is
// a span rather than nothing.
//
// It inherits the heading's display type from the <p> around it and takes
// only the shared name-as-a-link register on top: a resting underline, since
// it sits on a line beside a date that is not a link and a hover is not a
// thing a touch screen has. NAME_LINK_CLASS also carries the wrap every
// uncapped record value on this page needs — the name is a flex item here,
// so an unbreakable token is also its minimum width (VEN-990).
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
      // Named from the visible name, not from `target.label`: the label is
      // the whole joined address, and an accessible name that does not
      // contain the words on screen is one voice control cannot match. The
      // address is read out by the block below, whose own link leads with it.
      label={t('map.openInMaps', { label: name })}
      className={NAME_LINK_CLASS}
    >
      {name}
    </MapAnchor>
  )
}
