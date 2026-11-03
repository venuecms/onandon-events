import { MapPinIcon } from 'lucide-react'
import { EXTERNAL_LINK_CLASS } from '#/lib/display'
import { mapHref, opensInNewTab } from '#/lib/map/links'
import { useMapPlatform } from '#/lib/use-map-platform'
import { cn } from '#/lib/utils'
import type { MapTarget } from '#/lib/map/links'

// One address line, as a link into the viewer's map program (VEN-1005).
//
// Built on EXTERNAL_LINK_CLASS rather than re-spelled. That constant is the
// one way this app shows an outbound link, and it exists because two copies
// of it had already drifted — most of all in `wrap-anywhere`, which is not
// optional here: the label is an address straight out of a record and a flex
// item in this row, and `overflow-wrap: anywhere` is the one that also
// shrinks min-content, so a long unbroken token wraps inside the row instead
// of widening the page (see layout-overflow.test.ts).
//
// Three overrides on top, each a real difference from a ticket link:
//   - muted, like the plain text this replaces — the address is secondary to
//     the venue name above it and should not read as loudly as the links
//     further down;
//   - `items-start` plus the pin's own `mt-0.5`, so the icon sits with the
//     first line of a wrapped address rather than centred on the block;
//   - `self-start`, which sizes the hit area to the address the way the venue
//     link beside it does. Without it a flex column stretches the anchor
//     across the whole page width, so the blank space to the right of a short
//     address opens Maps with no sign that it is a link.
// Written at the usage site, not hoisted to a constant: layout-overflow's
// guard resolves EXTERNAL_LINK_CLASS by name where it appears in the
// `className` expression, and a hoisted `cn()` would hide it one level
// deeper — leaving the wrap check passing on nothing.
const MAP_LINK_OVERRIDES =
  'self-start items-start text-muted-foreground decoration-muted-foreground/30'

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
      className={cn(EXTERNAL_LINK_CLASS, MAP_LINK_OVERRIDES)}
      // The address alone says where, not that following it opens a map. An
      // aria-label rather than an `sr-only` span, which would be real
      // selectable text inside the anchor: copying the address would come
      // back with " — open in maps" stuck on the end, and copying the address
      // by hand is the thing this issue exists to replace. The label leads
      // with the visible text so voice control still matches what is on
      // screen.
      aria-label={`${target.label} — open in maps`}
    >
      {/* `mt-0.5` against `items-start`: the pin sits with the first line of
          a wrapped address rather than centred on the whole block. */}
      <MapPinIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      {target.label}
    </a>
  )
}
