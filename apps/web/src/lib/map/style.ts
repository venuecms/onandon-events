import type { MapOptions } from 'maplibre-gl'

// The basemap. maplibre is imported for its types only here — the value
// import lives in the lazily-loaded map component, so this module stays free
// of the renderer and can be read by anything.

// Esri's Light Gray Canvas, served without an API key. It is drawn as a
// backdrop for data rather than as a map to read on its own, which is exactly
// what a field of pins wants, and it is in the register of the Riso-Style
// theme — the Dark Gray sibling this used to request was, until VEN-1030
// turned the app over to paper.
//
// Not CARTO's positron, the obvious first choice: CARTO now stamps
// "API KEY REQUIRED" across every tile served without one.
// Not a hosted vector style.json either — keeping the style inline means the
// whole definition lives in this file (no second endpoint that can change
// shape underneath us, no glyph or sprite fetches, since pins are DOM markers
// and the style has no text layers of its own).
const ESRI_CANVAS =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas'

// Base and labels ship as separate services so that labels can sit at full
// strength over a knocked-back base.
const BASE_TILES = `${ESRI_CANVAS}/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`
const LABEL_TILES = `${ESRI_CANVAS}/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}`

// The service stops here; maplibre overzooms past it rather than going blank.
const MAX_TILE_ZOOM = 16

// Requesting tiles carries the provider's attribution obligation. maplibre
// mounts an AttributionControl that renders ATTRIBUTION as HTML. The parts
// outlived the second renderer that needed them (the event page's locator
// map, gone in VEN-1044) but stay the one spelling of the sentence — a
// drifted copy would drift a licence term.
type AttributionPart = string | { text: string; href: string }

const ATTRIBUTION_PARTS: readonly AttributionPart[] = [
  'Tiles ',
  { text: '© Esri', href: 'https://www.esri.com' },
  ' — Esri, HERE, Garmin, ',
  {
    text: '© OpenStreetMap',
    href: 'https://www.openstreetmap.org/copyright',
  },
  ' contributors, and the GIS user community',
]

export const ATTRIBUTION = ATTRIBUTION_PARTS.map((part) =>
  typeof part === 'string'
    ? part
    : `<a href="${part.href}" target="_blank" rel="noreferrer">${part.text}</a>`,
).join('')

// Matches --background in styles.css. It shows through the base tiles (see
// raster-opacity) to pull Esri's grey toward the theme's paper, and it backs
// the map wherever a tile is missing or still loading so gaps read as
// background rather than as a dark flash.
const BACKGROUND = '#fafafa'

// How far the base tiles are pulled toward the theme, and how far the labels
// are not.
//
// Brightness is at 1 — identity — because the move is no longer a dimming.
// Light Gray Canvas is already lighter than the paper in places, so the
// knock-back is opacity alone: the page tint behind the tiles pulls them
// toward #fafafa without crushing the road network into it.
const BASE_OPACITY = 0.72
const BASE_BRIGHTNESS_MAX = 1
const BASE_SATURATION = -0.25
const LABEL_OPACITY = 0.9

// Where the camera sits when there are no pins to frame: the whole world,
// rather than an arbitrary city that would read as a failed location guess.
export const FALLBACK_CAMERA = { center: [0, 25] as [number, number], zoom: 1 }

// Zoom to stop at when fitting the pins, so a single pin — a zero-area
// bounding box — lands at neighbourhood scale instead of maximum zoom.
export const FIT_MAX_ZOOM = 13

export const FIT_PADDING = 56

export function basemapStyle(): MapOptions['style'] {
  return {
    version: 8,
    sources: {
      basemap: {
        type: 'raster',
        tiles: [BASE_TILES],
        tileSize: 256,
        maxzoom: MAX_TILE_ZOOM,
        attribution: ATTRIBUTION,
      },
      labels: {
        type: 'raster',
        tiles: [LABEL_TILES],
        tileSize: 256,
        maxzoom: MAX_TILE_ZOOM,
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': BACKGROUND },
      },
      {
        id: 'basemap',
        type: 'raster',
        source: 'basemap',
        paint: {
          // Esri's light canvas is a shade cooler and busier than the paper.
          // Letting the themed background show through settles it onto the
          // page, which is also what makes ink pins read as pins.
          'raster-opacity': BASE_OPACITY,
          'raster-brightness-max': BASE_BRIGHTNESS_MAX,
          'raster-saturation': BASE_SATURATION,
        },
      },
      // Place names stay at full strength: fading them along with the base is
      // what turns a knocked-back basemap into an unreadable one.
      {
        id: 'labels',
        type: 'raster',
        source: 'labels',
        paint: { 'raster-opacity': LABEL_OPACITY },
      },
    ],
  }
}
