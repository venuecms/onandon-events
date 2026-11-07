import { MUTED_LINK_CLASS } from '#/lib/display'
import { mapHref, opensInNewTab } from '#/lib/map/links'
import { useMapPlatform } from '#/lib/use-map-platform'
import { cn } from '#/lib/utils'
import type { MapTarget } from '#/lib/map/links'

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
  // Null until hydration, and the two readings of that differ — which is why
  // the hook reports it rather than defaulting.
  //
  // The destination falls back to Google Maps, a plain https link that works
  // on every platform and the right thing to be stuck with if hydration never
  // arrives.
  //
  // The new tab does not, and must not: it belongs to a desktop, where the
  // destination really is a web page and the event page should survive it.
  // Both phone platforms hand the navigation to an app instead — iOS through
  // the maps.apple.com universal link, Android through Google Maps' verified
  // google.com/maps app link — so a tab opened for one is a tab the viewer
  // comes back to empty. Defaulting here would put `target="_blank"` in the
  // SSR markup every phone receives, and a tap before hydration on a cold
  // share-link open leaves exactly that. The cost the other way is a desktop
  // tap in that same window navigating in place, which the back button undoes.
  const platform = useMapPlatform()
  const newTab = opensInNewTab(platform)
  return (
    <a
      href={mapHref(target, platform ?? 'web')}
      target={newTab ? '_blank' : undefined}
      rel={newTab ? 'noreferrer' : undefined}
      // The muted register it shares with the page's credit link, plus
      // `self-start` so a flex column does not stretch the anchor across
      // the page width and make the blank space beside the brackets a map
      // link.
      className={cn(MUTED_LINK_CLASS, 'self-start')}
      // "[ map ]" alone does not say whose map. The label leads with the
      // place so a screen reader and voice control hear where the link goes,
      // while the visible text stays the frame's bracket link — and nothing
      // in it is selectable address text, whose copying-by-hand is what
      // VEN-1005 exists to replace.
      aria-label={`${target.label} — open in maps`}
    >
      [ map ]
    </a>
  )
}
