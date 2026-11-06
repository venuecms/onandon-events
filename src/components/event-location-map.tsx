import {
  ATTRIBUTION_PARTS,
  BASE_TILES,
  BASE_TILE_CSS,
  LABEL_TILES,
  LABEL_TILE_CSS,
} from '#/lib/map/style'
import { MARKER_BASE, MARKER_IDLE } from '#/lib/map/marker'
import { TILE_SIZE, locatorFrame, tileUrl } from '#/lib/map/locator'
import { mapHref, opensInNewTab } from '#/lib/map/links'
import { useMapPlatform } from '#/lib/use-map-platform'
import { cn } from '#/lib/utils'
import type { CSSProperties } from 'react'
import type { LocatorFrame, LocatorTarget } from '#/lib/map/locator'

// Where an event is, as a small map (VEN-1012). A grid of raster tiles and a
// pin — no renderer, no WebGL, no hydration needed to draw it. See
// lib/map/locator.ts for why this page does not mount the maplibre instance
// /map uses, and for the tile arithmetic.
//
// The whole map is a link into the viewer's own map program, the same
// destination the address line above it opens (MapLink). That is the move the
// map invites — a locator a viewer cannot pan is a picture of where to go,
// and the next thing they want is directions.

// One raster layer of the basemap. Two of these stack: Esri ships the dark
// canvas as a base service and a labels service precisely so the labels can
// sit at full strength over a dimmed base, which is what keeps a dark map
// readable (see style.ts).
function TileLayer({
  template,
  frame,
  layerStyle,
}: {
  template: string
  frame: LocatorFrame
  layerStyle: CSSProperties
}) {
  return (
    <div className="absolute inset-0" style={layerStyle}>
      {frame.tiles.map((tile) => (
        <img
          key={tile.key}
          src={tileUrl(template, tile.z, tile.x, tile.y)}
          // Decorative: the link around this map carries its accessible name,
          // and 6-12 tiles each announcing themselves would bury it. An empty
          // alt also means a tile that fails to load renders as nothing,
          // leaving the themed background rather than a broken-image mark.
          alt=""
          width={TILE_SIZE}
          height={TILE_SIZE}
          // The section this sits in is below the fold on every viewport, and
          // these are the only requests on the page a viewer may never need.
          loading="lazy"
          decoding="async"
          // max-w-none against Tailwind's preflight, which caps every img at
          // its container's width — a tile overhanging the frame is how the
          // grid covers it.
          className="pointer-events-none absolute max-w-none select-none"
          style={{ left: tile.left, top: tile.top }}
        />
      ))}
    </div>
  )
}

// Every place one event is, with the tile provider's attribution once
// underneath. Plural rather than a map() at the call site because the
// attribution belongs to the tiles and not to any one of them: rendered per
// map it is a licence sentence repeated verbatim under a record that names
// two venues, and hoisted to the route it is an obligation a caller can
// forget. Here it is exactly as many times as there are tile grids on the
// page, which is once.
//
// It also has to sit outside the anchors wrapping the maps, rather than
// inside one: the attribution is itself two links, and an anchor nested in
// an anchor is not what the parser builds — it closes the outer one, and the
// map stops being a link at all.
export function EventLocationMaps({ targets }: { targets: LocatorTarget[] }) {
  // The frames up front, so the attribution is governed by what will actually
  // be drawn. Computing it per map instead left an event whose only
  // coordinate fails the map's own gate (the 0,0 sentinel, out of range, NaN)
  // showing a bare tile licence under nothing at all.
  const drawable: Array<{ target: LocatorTarget; frame: LocatorFrame }> = []
  for (const target of targets) {
    const frame = locatorFrame(target.lat, target.lng)
    if (frame) drawable.push({ target, frame })
  }
  if (!drawable.length) return null
  return (
    <>
      {drawable.map(({ target, frame }) => (
        <EventLocationMap key={target.label} target={target} frame={frame} />
      ))}
      <p className="text-[11px] leading-snug text-muted-foreground">
        {ATTRIBUTION_PARTS.map((part) =>
          typeof part === 'string' ? (
            part
          ) : (
            <a
              key={part.href}
              href={part.href}
              target="_blank"
              rel="noreferrer"
              className="underline decoration-muted-foreground/30 underline-offset-2 transition hover:text-foreground"
            >
              {part.text}
            </a>
          ),
        )}
      </p>
    </>
  )
}

function EventLocationMap({
  target,
  frame,
}: {
  target: LocatorTarget
  frame: LocatorFrame
}) {
  // Null until hydration, and the two readings of that differ — the same
  // split MapLink documents at length. The destination falls back to Google
  // Maps, which works everywhere; the new tab does not, because 'web' is
  // exactly what a phone would be mistaken for and a phone that hands the
  // link to its map app is left holding an empty tab.
  const platform = useMapPlatform()
  const newTab = opensInNewTab(platform)

  // A bare anchor, and deliberately not a <figure> with the attribution as
  // its <figcaption>: a figure takes its caption as its accessible name, so
  // each map would have announced itself as the Esri licence sentence rather
  // than as the place it shows.
  const map = (
    <a
      href={mapHref(target, platform ?? 'web')}
      target={newTab ? '_blank' : undefined}
      rel={newTab ? 'noreferrer' : undefined}
      // The map says where, not that tapping it opens anything, and its
      // tiles are decorative — so this anchor is the whole accessible name.
      //
      // "Map of", and not MapLink's bare `<label> — open in maps`: the
      // header already carries that exact anchor, to this exact
      // destination, derived from this exact label. Two links with one name
      // is a link list with the same entry twice and a Voice Control
      // "say a number" prompt where a direct hit should have been. Still
      // *contains* the label, so voice control and search match the address
      // on screen either way.
      aria-label={`Map of ${target.label} — open in maps`}
      // bg-background is the same #fafafa the style's background layer
      // paints (style.test.ts pins both to --background), so a tile still
      // loading or missing reads as page rather than as a dark hole.
      className="relative block w-full overflow-hidden rounded-lg bg-background ring-1 ring-border"
      style={{ height: frame.height, maxWidth: frame.width }}
    >
      {/* The frame at its own fixed size, centred. Narrower viewports clip
          it symmetrically, which is what keeps the pin in the middle of
          whatever is visible without a second frame, a measurement, or a
          hydration pass. (Not a saving in tiles — see LOCATOR_WIDTH.) */}
      <div
        className="absolute top-0 left-1/2 -translate-x-1/2"
        style={{ width: frame.width, height: frame.height }}
      >
        {/* The tiles only come light, so dark mode inverts them, and the pin
            stays outside the filter. */}
        <div className="absolute inset-0 dark:invert dark:hue-rotate-180">
          <TileLayer
            template={BASE_TILES}
            frame={frame}
            layerStyle={BASE_TILE_CSS}
          />
          <TileLayer
            template={LABEL_TILES}
            frame={frame}
            layerStyle={LABEL_TILE_CSS}
          />
        </div>
        {/* Centred on the coordinate by its own middle, the way maplibre
            centres a marker element on its LngLat — so the dot marks the
            point rather than hanging below and right of it. */}
        <span
          className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: frame.pin.left, top: frame.pin.top }}
        >
          <span className={cn(MARKER_BASE, MARKER_IDLE)} aria-hidden />
        </span>
      </div>
    </a>
  )

  return (
    <div className="flex flex-col gap-1.5">
      {map}
      {/* Which place this map shows. Always, not only when there are two to
          tell apart: the addresses live in the page header, a scroll above
          this section, so even one uncaptioned map leaves a sighted viewer
          to infer which of them it is — and a record naming two venues
          where only one carries a coordinate draws exactly one map under a
          header listing both. The aria-label says it for a screen reader
          either way; this is the same answer on screen.

          wrap-anywhere, like every other line of record text on this page:
          the label is an address straight out of a record, and
          `overflow-wrap: anywhere` is the one that also shrinks min-content,
          so an unbroken token wraps instead of widening the page (see
          layout-overflow.test.ts). */}
      <p className="text-sm wrap-anywhere text-muted-foreground">
        {target.label}
      </p>
    </div>
  )
}
